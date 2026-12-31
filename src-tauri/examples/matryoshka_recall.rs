//! Benchmark Q3 on real data: how much retrieval quality does truncating nomic-embed-text-v1.5
//! from 768 to 256 dimensions cost on the Vital Articles library?
//!
//! 1. Samples `--pool` passages from the parsed chunks (fixed seed), and picks `--queries` of them
//!    as targets.
//! 2. A local chat model writes one question per target passage (cached in
//!    `<data dir>/eval/matryoshka_questions.jsonl`, so reruns skip this step).
//! 3. Embeds the pool and the questions once at the full 768 dimensions on the GPU
//!    (`llama-server --embedding`, the same model and inputs as `ingest_corpus --gpu`).
//! 4. For each dimension, applies the app's Matryoshka truncation and ranks the whole pool by
//!    exact cosine similarity; reports MRR@10, recall@1 and recall@10 and the 256/768 retention.
//! 5. Also runs the 256-dim questions against the full installed library (exact search), which is
//!    what the app actually does.
//!
//! cargo run --release --example matryoshka_recall -- \
//!     [--data-dir data] [--input data/ingest/vital_chunks.jsonl] [--pool 20000] [--queries 300] \
//!     [--chat-model data/models/Qwen2.5-7B-Instruct-Q4_K_M.gguf]
//!
//! `--data-dir` holds the library, encoders and llama-server (default: the installed app's data
//! directory, `storage::resolve_data_dir`). The other paths default to the repo's `data/`.
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use alexandria_lib::retrieval::encoders;
use alexandria_lib::sidecar::{resolve_server_binary, LlamaServerSupervisor};
use alexandria_lib::storage::lance::{KnnMode, LanceStorage};
use alexandria_lib::storage::resolve_data_dir;
use serde::{Deserialize, Serialize};

const DIMS: [usize; 5] = [768, 512, 256, 128, 64];
const SEED: u64 = 0x5eed_2026;

struct Args {
    data_dir: PathBuf,
    input: PathBuf,
    pool: usize,
    queries: usize,
    chat_model: PathBuf,
}

fn parse_args() -> Result<Args, String> {
    let data = alexandria_lib::storage::dev_data_dir();
    let mut a = Args {
        data_dir: resolve_data_dir(),
        input: data.join("ingest/vital_chunks.jsonl"),
        pool: 20_000,
        queries: 300,
        chat_model: data.join("models/Qwen2.5-7B-Instruct-Q4_K_M.gguf"),
    };
    let mut it = std::env::args().skip(1);
    while let Some(flag) = it.next() {
        let mut value = || it.next().ok_or(format!("{} needs a value", flag));
        match flag.as_str() {
            "--data-dir" => {
                let d = PathBuf::from(value()?);
                a.data_dir = fs::canonicalize(&d).map_err(|e| format!("--data-dir {}: {}", d.display(), e))?;
            }
            "--input" => a.input = PathBuf::from(value()?),
            "--pool" => a.pool = value()?.parse().map_err(|e| format!("--pool: {}", e))?,
            "--queries" => a.queries = value()?.parse().map_err(|e| format!("--queries: {}", e))?,
            "--chat-model" => a.chat_model = PathBuf::from(value()?),
            other => return Err(format!("Unknown argument: {}", other)),
        }
    }
    if a.queries > a.pool {
        return Err("--queries can't exceed --pool".into());
    }
    Ok(a)
}

#[derive(Deserialize, Clone)]
struct Chunk {
    chunk_id: u64,
    article_title: String,
    section_path: String,
    text: String,
}

#[derive(Serialize, Deserialize)]
struct Question {
    chunk_id: u64,
    question: String,
}

/// splitmix64: a small deterministic generator, so the sample is the same on every run.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }
}

/// Reservoir sample of `n` chunks; the first `queries` with enough text to ask about are targets.
fn sample(path: &Path, n: usize) -> Result<Vec<Chunk>, String> {
    let f = File::open(path).map_err(|e| format!("Opening {}: {}", path.display(), e))?;
    let mut rng = Rng(SEED);
    let mut pool: Vec<Chunk> = Vec::with_capacity(n);
    for (i, line) in BufReader::new(f).lines().enumerate() {
        let line = line.map_err(|e| e.to_string())?;
        let j = if i < n { i } else { (rng.next() % (i as u64 + 1)) as usize };
        if j < n {
            let c: Chunk = serde_json::from_str(&line).map_err(|e| format!("Line {}: {}", i + 1, e))?;
            if i < n { pool.push(c) } else { pool[j] = c }
        }
    }
    // Shuffle so the target slice isn't biased toward the start of the file.
    for i in (1..pool.len()).rev() {
        let j = (rng.next() % (i as u64 + 1)) as usize;
        pool.swap(i, j);
    }
    Ok(pool)
}

/// A `llama-server` child process, killed on drop.
struct Server {
    child: Child,
    url: String,
    client: reqwest::Client,
}

impl Server {
    async fn start(model: &Path, extra: &[&str]) -> Result<Self, String> {
        let binary = resolve_server_binary().ok_or("llama-server not found (expected in <data dir>/bin)")?;
        let dir = binary.parent().ok_or("llama-server has no parent directory")?;
        let port = LlamaServerSupervisor::find_available_port();
        let child = Command::new(&binary)
            .current_dir(dir)
            .env("DYLD_LIBRARY_PATH", dir)
            .args(["--host", "127.0.0.1", "--port", &port.to_string(), "--n-gpu-layers", "99", "--model"])
            .arg(model)
            .args(extra)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Starting llama-server: {}", e))?;
        let me = Self { child, url: format!("http://127.0.0.1:{}", port), client: reqwest::Client::new() };
        let deadline = Instant::now() + Duration::from_secs(180);
        loop {
            if let Ok(r) = me.client.get(format!("{}/health", me.url)).send().await {
                if r.status().is_success() {
                    return Ok(me);
                }
            }
            if Instant::now() > deadline {
                return Err(format!("llama-server ({}) did not become ready", model.display()));
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
    }

    async fn post(&self, path: &str, body: serde_json::Value) -> Result<serde_json::Value, String> {
        let resp = self.client.post(format!("{}{}", self.url, path)).json(&body).send().await.map_err(|e| e.to_string())?;
        let status = resp.status();
        let v: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
        if !status.is_success() {
            return Err(format!("HTTP {}: {}", status, v.to_string().chars().take(300).collect::<String>()));
        }
        Ok(v)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

const QUESTION_PROMPT: &str = "Below is a passage from an encyclopedia. Write one question that a curious reader \
might type into a search box and that this passage answers. Use your own words: don't copy distinctive phrases \
from the passage, don't refer to \"the passage\" or \"the text\", and don't name the article's title unless the \
question makes no sense without it. Reply with the question only.";

async fn generate_questions(model: &Path, targets: &[Chunk], cache: &Path) -> Result<Vec<Question>, String> {
    let mut have: HashMap<u64, String> = HashMap::new();
    if let Ok(f) = File::open(cache) {
        for line in BufReader::new(f).lines().map_while(Result::ok) {
            if let Ok(q) = serde_json::from_str::<Question>(&line) {
                have.insert(q.chunk_id, q.question);
            }
        }
    }
    let missing: Vec<&Chunk> = targets.iter().filter(|c| !have.contains_key(&c.chunk_id)).collect();
    if !missing.is_empty() {
        println!("Writing {} questions with {} ...", missing.len(), model.file_name().unwrap_or_default().to_string_lossy());
        let server = Server::start(model, &["--ctx-size", "4096", "--parallel", "1"]).await?;
        fs::create_dir_all(cache.parent().unwrap()).map_err(|e| e.to_string())?;
        let mut out = fs::OpenOptions::new().create(true).append(true).open(cache).map_err(|e| e.to_string())?;
        let t = Instant::now();
        for (i, c) in missing.iter().enumerate() {
            let passage = encoders::passage_text(&c.article_title, &c.section_path, &c.text);
            let v = server
                .post("/v1/chat/completions", serde_json::json!({
                    "messages": [
                        {"role": "system", "content": QUESTION_PROMPT},
                        {"role": "user", "content": passage},
                    ],
                    "temperature": 0.0,
                    "max_tokens": 64,
                }))
                .await?;
            let q = v["choices"][0]["message"]["content"].as_str().unwrap_or("").trim().trim_matches('"').to_string();
            if q.is_empty() {
                continue;
            }
            writeln!(out, "{}", serde_json::to_string(&Question { chunk_id: c.chunk_id, question: q.clone() }).unwrap())
                .map_err(|e| e.to_string())?;
            have.insert(c.chunk_id, q);
            if (i + 1) % 25 == 0 {
                println!("  {}/{} ({:.1}s each)", i + 1, missing.len(), t.elapsed().as_secs_f64() / (i + 1) as f64);
            }
        }
    }
    Ok(targets
        .iter()
        .filter_map(|c| have.get(&c.chunk_id).map(|q| Question { chunk_id: c.chunk_id, question: q.clone() }))
        .collect())
}

/// Full-length (768) embeddings, as returned by the model before truncation.
async fn embed_full(server: &Server, inputs: &[String]) -> Result<Vec<Vec<f32>>, String> {
    let mut out = Vec::with_capacity(inputs.len());
    let t = Instant::now();
    for (n, group) in inputs.chunks(64).enumerate() {
        let v = server.post("/v1/embeddings", serde_json::json!({ "input": group })).await?;
        let mut data: Vec<(usize, Vec<f32>)> = v["data"]
            .as_array()
            .ok_or("Embedding response has no data")?
            .iter()
            .map(|d| {
                let idx = d["index"].as_u64().unwrap_or(0) as usize;
                let e = d["embedding"].as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0) as f32).collect()).unwrap_or_default();
                (idx, e)
            })
            .collect();
        if data.len() != group.len() {
            return Err(format!("Asked for {} embeddings, got {}", group.len(), data.len()));
        }
        data.sort_by_key(|d| d.0);
        out.extend(data.into_iter().map(|d| d.1));
        if inputs.len() > 1000 && (n + 1) % 50 == 0 {
            println!("  {}/{} ({:.0}/s)", out.len(), inputs.len(), out.len() as f64 / t.elapsed().as_secs_f64());
        }
    }
    Ok(out)
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

struct Score {
    mrr10: f64,
    r1: f64,
    r10: f64,
}

/// `ranks[i]` = 1-based rank of question i's passage, or None if outside the top 10.
fn score(ranks: &[Option<usize>]) -> Score {
    let n = ranks.len().max(1) as f64;
    Score {
        mrr10: ranks.iter().map(|r| r.map_or(0.0, |r| 1.0 / r as f64)).sum::<f64>() / n,
        r1: ranks.iter().filter(|r| **r == Some(1)).count() as f64 / n,
        r10: ranks.iter().filter(|r| r.is_some()).count() as f64 / n,
    }
}

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("error: {}", e);
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let args = parse_args()?;
    // Encoders and llama-server are resolved through the data dir too, so point it at the target.
    std::env::set_var(alexandria_lib::storage::DATA_DIR_ENV, &args.data_dir);
    let data = args.data_dir.clone();

    let t = Instant::now();
    let pool = sample(&args.input, args.pool)?;
    println!("Sampled {} passages from {} ({:.1}s)", pool.len(), args.input.display(), t.elapsed().as_secs_f64());
    let targets: Vec<Chunk> = pool.iter().filter(|c| c.text.split_whitespace().count() >= 60).take(args.queries).cloned().collect();

    let cache = data.join("eval/matryoshka_questions.jsonl");
    let questions = generate_questions(&args.chat_model, &targets, &cache).await?;
    println!("{} questions (cached in {})", questions.len(), cache.display());

    println!("Embedding {} passages and {} questions at 768 dimensions ...", pool.len(), questions.len());
    let gguf = encoders::spec_dir(&encoders::EMBEDDER_GGUF).join("model.gguf");
    let server = Server::start(
        &gguf,
        &["--embedding", "--pooling", "mean", "--parallel", "1", "--ctx-size", "32768", "--batch-size", "32768", "--ubatch-size", "8192"],
    )
    .await?;
    let texts: Vec<String> = pool.iter().map(|c| encoders::passage_text(&c.article_title, &c.section_path, &c.text)).collect();
    let doc_inputs = encoders::document_inputs(&texts)?;
    let doc_full = embed_full(&server, &doc_inputs).await?;
    let q_inputs: Vec<String> = questions.iter().map(|q| format!("{}{}", encoders::QUERY_PREFIX, q.question)).collect();
    let q_full = embed_full(&server, &q_inputs).await?;
    drop(server);

    let index_of: HashMap<u64, usize> = pool.iter().enumerate().map(|(i, c)| (c.chunk_id, i)).collect();
    let target_idx: Vec<usize> = questions.iter().map(|q| index_of[&q.chunk_id]).collect();

    println!("\nExact search over the {}-passage sample, {} questions:\n", pool.len(), questions.len());
    println!("  dims   MRR@10   recall@1   recall@10   MRR vs 768");
    let mut base = 0.0;
    for dim in DIMS {
        let docs: Vec<Vec<f32>> = doc_full.iter().map(|v| encoders::matryoshka(v, dim)).collect();
        let mut ranks = Vec::with_capacity(q_full.len());
        for (q, &ti) in q_full.iter().zip(&target_idx) {
            let qv = encoders::matryoshka(q, dim);
            let target = dot(&qv, &docs[ti]);
            // Rank = 1 + passages scoring strictly higher than the right one.
            let above = docs.iter().filter(|d| dot(&qv, d) > target).count();
            ranks.push(if above < 10 { Some(above + 1) } else { None });
        }
        let s = score(&ranks);
        if dim == 768 {
            base = s.mrr10;
        }
        println!(
            "  {:>4}   {:.3}    {:>5.1}%     {:>5.1}%      {:>5.1}%{}",
            dim, s.mrr10, 100.0 * s.r1, 100.0 * s.r10, 100.0 * s.mrr10 / base, if dim == 256 { "   <- the app" } else { "" }
        );
    }

    // What the app does: 256-dim questions against every passage in the installed library.
    let lance_dir = data.join("corpus.lance");
    if lance_dir.is_dir() {
        let lance = LanceStorage::new(lance_dir);
        let mut ranks = Vec::with_capacity(q_full.len());
        for (q, question) in q_full.iter().zip(&questions) {
            let hits = lance.search_knn_with(&encoders::matryoshka(q, 256), 10, KnnMode::Exact).await?;
            ranks.push(hits.iter().position(|h| h.0 == question.chunk_id).map(|p| p + 1));
        }
        let s = score(&ranks);
        println!(
            "\nSame questions at 256 dims against the full library ({}), exact search:\n  MRR@10 {:.3}   recall@1 {:.1}%   recall@10 {:.1}%",
            encoders::read_manifest(&data).map(|m| format!("{} passages", m.chunk_count)).unwrap_or_default(),
            s.mrr10, 100.0 * s.r1, 100.0 * s.r10
        );
    }
    Ok(())
}
