//! Corpus ingestion pipeline (Blueprint B).
//!
//! Reads parsed chunks (from `tools/ingest/structured_wikipedia.py`), embeds each one with
//! nomic-embed-text-v1.5, and builds:
//! 1. `corpus.lance`: LanceDB table with 256-dim vectors and an IVF-SQ index.
//! 2. `tantivy_index/`: BM25 index with field boosting.
//! 3. `corpus_manifest.json`: which embedder produced the vectors (checked at query time).
//!
//! Input is either a JSON array or JSONL (one chunk per line, streamed, for full-size corpora).
//!
//! ```text
//! cargo run --release --example ingest_corpus -- [--input chunks.jsonl] [--data-dir DIR]
//!     [--gpu] [--install-encoders] [--fresh] [--batch N]
//! ```
//! - `--gpu`: embed on the GPU through `llama-server --embedding` (Metal on Apple Silicon,
//!   ~60 passages/s on an M-series Mac vs ~6/s on CPU). Vectors match the CPU embedder.
//! - Without `--data-dir`: debug builds write to the repo's `data/`, release builds to the
//!   installed app's data directory (`storage::resolve_data_dir`).
//!
//! See [[stratified-corpus-storage]], [[lancedb-and-arrow-schema]], and [[tantivy-bm25-lexical-index]].

use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use alexandria_lib::retrieval::encoders::{self, CorpusManifest, EncoderSpec};
use alexandria_lib::storage::lance::{LanceStorage, WikiChunkRecord, EMBEDDING_DIM};
use alexandria_lib::storage::tantivy::TantivySearcher;

/// Chunks are read, embedded and written in groups of this many.
const FLUSH_ROWS: usize = 4096;

struct Args {
    input: PathBuf,
    data_dir: PathBuf,
    install_encoders: bool,
    fresh: bool,
    gpu: bool,
    batch: Option<usize>,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args {
        input: alexandria_lib::storage::dev_data_dir().join("sample_corpus.json"),
        data_dir: alexandria_lib::storage::resolve_data_dir(),
        install_encoders: false,
        fresh: false,
        gpu: false,
        batch: None,
    };
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{} needs a value", a));
        match a.as_str() {
            "--input" => args.input = PathBuf::from(value()?),
            "--data-dir" => args.data_dir = PathBuf::from(value()?),
            "--batch" => args.batch = Some(value()?.parse().map_err(|_| "--batch must be a number")?),
            "--install-encoders" => args.install_encoders = true,
            "--fresh" => args.fresh = true,
            "--gpu" => args.gpu = true,
            other => return Err(format!("Unknown argument: {}", other)),
        }
    }
    Ok(args)
}

/// Yields chunks from a JSON array (loaded whole) or JSONL (streamed).
fn read_chunks(path: &Path) -> Result<Box<dyn Iterator<Item = Result<WikiChunkRecord, String>>>, String> {
    let file = File::open(path).map_err(|e| format!("Opening {:?}: {}", path, e))?;
    let mut reader = BufReader::with_capacity(1 << 20, file);
    let first = reader
        .fill_buf()
        .map_err(|e| e.to_string())?
        .iter()
        .find(|b| !b.is_ascii_whitespace())
        .copied();
    if first == Some(b'[') {
        let chunks: Vec<WikiChunkRecord> = serde_json::from_reader(reader).map_err(|e| e.to_string())?;
        Ok(Box::new(chunks.into_iter().map(Ok)))
    } else {
        Ok(Box::new(reader.lines().enumerate().filter_map(|(n, line)| match line {
            Ok(l) if l.trim().is_empty() => None,
            Ok(l) => Some(serde_json::from_str(&l).map_err(|e| format!("Line {}: {}", n + 1, e))),
            Err(e) => Some(Err(e.to_string())),
        })))
    }
}

// ---------------------------------------------------------------------------------------------
// Embedding backends
// ---------------------------------------------------------------------------------------------

/// `llama-server` in embedding mode, killed on drop.
struct GpuEmbedder {
    child: Child,
    url: String,
    client: reqwest::Client,
}

impl GpuEmbedder {
    async fn start() -> Result<Self, String> {
        let binary = alexandria_lib::sidecar::resolve_server_binary()
            .ok_or("llama-server not found (expected in <data dir>/bin)")?;
        let model = encoders::spec_dir(&encoders::EMBEDDER_GGUF).join("model.gguf");
        let port = alexandria_lib::sidecar::LlamaServerSupervisor::find_available_port();
        let dir = binary.parent().ok_or("llama-server has no parent directory")?;
        let child = Command::new(&binary)
            .current_dir(dir)
            .env("DYLD_LIBRARY_PATH", dir)
            .args(["--host", "127.0.0.1", "--port", &port.to_string(), "--model"])
            .arg(&model)
            // Each request carries a whole batch, so the physical batch must hold it.
            .args(["--embedding", "--pooling", "mean", "--n-gpu-layers", "99", "--parallel", "1"])
            .args(["--ctx-size", "32768", "--batch-size", "32768", "--ubatch-size", "8192"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Starting llama-server: {}", e))?;
        let me = Self { child, url: format!("http://127.0.0.1:{}", port), client: reqwest::Client::new() };
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            if let Ok(r) = me.client.get(format!("{}/health", me.url)).send().await {
                if r.status().is_success() {
                    return Ok(me);
                }
            }
            if Instant::now() > deadline {
                return Err("llama-server did not become ready within 60s".into());
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    async fn embed(&self, texts: &[String], batch: usize) -> Result<Vec<Vec<f32>>, String> {
        #[derive(serde::Deserialize)]
        struct Item {
            embedding: Vec<f32>,
            index: usize,
        }
        #[derive(serde::Deserialize)]
        struct Resp {
            data: Vec<Item>,
        }
        let mut out = Vec::with_capacity(texts.len());
        for group in texts.chunks(batch.max(1)) {
            // Prefixed and truncated exactly as the CPU embedder would see them.
            let input = encoders::document_inputs(group)?;
            let resp = self
                .client
                .post(format!("{}/v1/embeddings", self.url))
                .json(&serde_json::json!({ "input": input }))
                .send()
                .await
                .map_err(|e| format!("Embedding request: {}", e))?;
            if !resp.status().is_success() {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Err(format!("Embedding request failed: HTTP {}: {}", status, body.chars().take(300).collect::<String>()));
            }
            let mut data = resp.json::<Resp>().await.map_err(|e| format!("Embedding response: {}", e))?.data;
            if data.len() != group.len() {
                return Err(format!("Asked for {} embeddings, got {}", group.len(), data.len()));
            }
            data.sort_by_key(|d| d.index);
            out.extend(data.into_iter().map(|d| encoders::matryoshka(&d.embedding, EMBEDDING_DIM)));
        }
        Ok(out)
    }
}

impl Drop for GpuEmbedder {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

enum Embedder {
    /// In-process ONNX Runtime (what the app uses for queries).
    Cpu,
    Gpu(GpuEmbedder),
}

impl Embedder {
    async fn embed(&self, texts: Vec<String>, batch: usize) -> Result<Vec<Vec<f32>>, String> {
        match self {
            Embedder::Cpu => tokio::task::spawn_blocking(move || {
                let refs: Vec<&str> = texts.iter().map(String::as_str).collect();
                encoders::embed_documents(&refs, batch)
            })
            .await
            .map_err(|e| e.to_string())?,
            Embedder::Gpu(g) => g.embed(&texts, batch).await,
        }
    }
}

async fn ensure_installed(spec: &EncoderSpec, allow_download: bool) -> Result<(), String> {
    if encoders::is_installed(spec) {
        return Ok(());
    }
    if !allow_download {
        return Err(format!("{} is not installed. Re-run with --install-encoders.", spec.name));
    }
    println!("Downloading {} ({:.0} MB)...", spec.name, encoders::total_bytes(spec) as f64 / 1e6);
    encoders::install(spec, tokio::sync::watch::channel(false).1, |_, _| {}).await.map(|_| ())
}

// ---------------------------------------------------------------------------------------------

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("Error: {}", e);
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let args = parse_args()?;
    // Encoders and llama-server are resolved through the data dir too, so point it at the target.
    std::env::set_var(alexandria_lib::storage::DATA_DIR_ENV, &args.data_dir);

    let lance_path = args.data_dir.join("corpus.lance");
    let tantivy_path = args.data_dir.join("tantivy_index");

    println!("Input:     {:?}", args.input);
    println!("Data dir:  {:?}", args.data_dir);
    println!("Embedding: {}", if args.gpu { "GPU (llama-server)" } else { "CPU (ONNX Runtime)" });

    // The app needs both of these at query time, so a usable data dir always has them.
    ensure_installed(&encoders::EMBEDDER, args.install_encoders).await?;
    ensure_installed(&encoders::RERANKER, args.install_encoders).await?;
    if args.gpu {
        ensure_installed(&encoders::EMBEDDER_GGUF, args.install_encoders).await?;
    }

    if lance_path.exists() || tantivy_path.exists() {
        if !args.fresh {
            return Err("A corpus already exists in the data dir. Pass --fresh to replace it.".into());
        }
        let _ = std::fs::remove_dir_all(&lance_path);
        let _ = std::fs::remove_dir_all(&tantivy_path);
    }
    // Removed up front so an interrupted build is never mistaken for a finished one.
    let _ = std::fs::remove_file(encoders::manifest_path(&args.data_dir));

    // CPU: ONNX Runtime is fastest one passage at a time (batching pads and slows it down).
    let batch = args.batch.unwrap_or(if args.gpu { 64 } else { 1 });
    let embedder = if args.gpu { Embedder::Gpu(GpuEmbedder::start().await?) } else { Embedder::Cpu };

    let tantivy = TantivySearcher::open_or_create(&tantivy_path)?;
    let mut writer = tantivy.bulk_writer(512_000_000)?;
    let lance = LanceStorage::new(lance_path.clone());

    let start = Instant::now();
    let mut total: u64 = 0;
    let mut chunks = read_chunks(&args.input)?.peekable();
    while chunks.peek().is_some() {
        let mut group: Vec<WikiChunkRecord> = Vec::with_capacity(FLUSH_ROWS);
        for c in chunks.by_ref().take(FLUSH_ROWS) {
            group.push(c?);
        }
        let texts: Vec<String> = group
            .iter()
            .map(|c| encoders::passage_text(&c.article_title, &c.section_path, &c.text))
            .collect();
        let vectors = embedder.embed(texts, batch).await?;
        for (chunk, v) in group.iter_mut().zip(vectors) {
            chunk.vector = v;
        }
        tantivy.add_chunks(&writer, &group)?;
        lance.insert_chunks(&group).await?;
        total += group.len() as u64;
        let rate = total as f64 / start.elapsed().as_secs_f64().max(1e-3);
        println!("  {:>10} chunks  ({:.1}/s)", total, rate);
    }
    drop(embedder);
    if total == 0 {
        return Err("Input contained no chunks.".into());
    }

    println!("Committing lexical index...");
    writer.commit().map_err(|e| format!("Tantivy commit: {}", e))?;
    writer.wait_merging_threads().map_err(|e| format!("Tantivy merge: {}", e))?;

    println!("Compacting and indexing vectors...");
    let rows = lance.finalize().await?;

    encoders::write_manifest(
        &args.data_dir,
        &CorpusManifest {
            embedding_model: encoders::EMBEDDER.id.to_string(),
            embedding_dim: EMBEDDING_DIM,
            chunk_count: rows as u64,
            built_at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs().to_string())
                .unwrap_or_default(),
        },
    )?;

    println!("Done: {} chunks in {:.1?}", total, start.elapsed());
    Ok(())
}
