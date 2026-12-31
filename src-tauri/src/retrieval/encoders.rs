//! On-device ONNX encoders used by retrieval:
//! - **Embedder**: nomic-embed-text-v1.5 (fp32), truncated Matryoshka-style to 256 dims.
//!   The int8 export uses *dynamic* quantisation, whose activation scales depend on the whole
//!   batch, so the same passage would embed differently depending on its neighbours. fp32 is
//!   batch-invariant, which matters because the corpus and the queries are embedded separately.
//! - **Reranker**: cross-encoder/ms-marco-MiniLM-L6-v2 (fp32), scores (query, passage) pairs.
//!
//! Weights live in `<data dir>/encoders/<id>/` and are downloaded only when the user asks
//! (see [`install`]). Both are pinned to an exact Hugging Face revision so that a corpus
//! embedded today and a query embedded later always come from the same model.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use fastembed::{
    AutoDevicePolicy,
    InitOptionsUserDefined, Pooling, QuantizationMode, RerankInitOptionsUserDefined, TextEmbedding,
    TextRerank, TokenizerFiles, UserDefinedEmbeddingModel, UserDefinedRerankingModel,
};
use serde::{Deserialize, Serialize};

use crate::storage::lance::EMBEDDING_DIM;

pub struct EncoderFile {
    /// Path inside the Hugging Face repo.
    pub remote: &'static str,
    /// File name on disk.
    pub local: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

pub struct EncoderSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub repo: &'static str,
    pub revision: &'static str,
    pub files: &'static [EncoderFile],
}

const TOKENIZER_FILES: [&str; 4] =
    ["tokenizer.json", "config.json", "special_tokens_map.json", "tokenizer_config.json"];

pub const EMBEDDER: EncoderSpec = EncoderSpec {
    id: "nomic-embed-text-v1.5-fp32",
    name: "Nomic Embed Text v1.5",
    repo: "nomic-ai/nomic-embed-text-v1.5",
    revision: "e9b6763023c676ca8431644204f50c2b100d9aab",
    files: &[
        EncoderFile { remote: "onnx/model.onnx", local: "model.onnx", size: 547_310_275, sha256: "147d5aa88c2101237358e17796cf3a227cead1ec304ec34b465bb08e9d952965" },
        EncoderFile { remote: "tokenizer.json", local: "tokenizer.json", size: 711_396, sha256: "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66" },
        EncoderFile { remote: "config.json", local: "config.json", size: 2_538, sha256: "9ab00bd92cee80a569f708140b7b6c1661a65891ff3765b1519e181ba2f2c92b" },
        EncoderFile { remote: "special_tokens_map.json", local: "special_tokens_map.json", size: 695, sha256: "5d5b662e421ea9fac075174bb0688ee0d9431699900b90662acd44b2a350503a" },
        EncoderFile { remote: "tokenizer_config.json", local: "tokenizer_config.json", size: 1_191, sha256: "d7e0000bcc80134debd2222220427e6bf5fa20a669f40a0d0d1409cc18e0a9bc" },
    ],
};

/// The same nomic-embed-text-v1.5 weights as GGUF (f16), used only to *build* corpora on the GPU
/// through `llama-server --embedding` (~10x the CPU rate on Apple Silicon). Checked against
/// [`EMBEDDER`]: after [`matryoshka`], cosine similarity between the two is 1.0000 for the same
/// text, so vectors from either are interchangeable and the corpus manifest records `EMBEDDER.id`.
pub const EMBEDDER_GGUF: EncoderSpec = EncoderSpec {
    id: "nomic-embed-text-v1.5-f16-gguf",
    name: "Nomic Embed Text v1.5 (GPU build)",
    repo: "nomic-ai/nomic-embed-text-v1.5-GGUF",
    revision: "0188c9bf409793f810680a5a431e7b899c46104c",
    files: &[EncoderFile {
        remote: "nomic-embed-text-v1.5.f16.gguf",
        local: "model.gguf",
        size: 274_290_560, sha256: "f7af6f66802f4df86eda10fe9bbcfc75c39562bed48ef6ace719a251cf1c2fdb",
    }],
};

/// fp32 for the same reason as the embedder: the int8 exports quantise dynamically, so a
/// passage's score would depend on which other candidates share its batch. L6 rather than L2:
/// L2 misses paraphrases (scored a correct answer 0.00003 that L6 scores highly).
pub const RERANKER: EncoderSpec = EncoderSpec {
    id: "ms-marco-minilm-l6-v2-fp32",
    name: "MS MARCO MiniLM-L6 reranker",
    repo: "cross-encoder/ms-marco-MiniLM-L6-v2",
    revision: "233902d25c440f23af6f7d6e94d2946bac0bee0a",
    files: &[
        EncoderFile { remote: "onnx/model.onnx", local: "model.onnx", size: 91_011_230, sha256: "5d3e70fd0c9ff14b9b5169a51e957b7a9c74897afd0a35ce4bd318150c1d4d4a" },
        EncoderFile { remote: "tokenizer.json", local: "tokenizer.json", size: 711_396, sha256: "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66" },
        EncoderFile { remote: "config.json", local: "config.json", size: 794, sha256: "380e02c93f431831be65d99a4e7e5f67c133985bf2e77d9d4eba46847190bacc" },
        EncoderFile { remote: "special_tokens_map.json", local: "special_tokens_map.json", size: 132, sha256: "3c3507f36dff57bce437223db3b3081d1e2b52ec3e56ee55438193ecb2c94dd6" },
        EncoderFile { remote: "tokenizer_config.json", local: "tokenizer_config.json", size: 1_330, sha256: "a5c2e5a7b1a29a0702cd28c08a399b5ecc110c263009d17f7e3b415f25905fd8" },
    ],
};

/// nomic-embed-text-v1.5 is trained with task prefixes; queries and documents must use them.
pub const QUERY_PREFIX: &str = "search_query: ";
pub const DOCUMENT_PREFIX: &str = "search_document: ";

pub fn encoders_dir() -> PathBuf {
    crate::storage::resolve_data_dir().join("encoders")
}

pub fn spec_dir(spec: &EncoderSpec) -> PathBuf {
    encoders_dir().join(spec.id)
}

pub fn is_installed(spec: &EncoderSpec) -> bool {
    let dir = spec_dir(spec);
    spec.files.iter().all(|f| {
        std::fs::metadata(dir.join(f.local)).map(|m| m.len() == f.size).unwrap_or(false)
    })
}

pub fn total_bytes(spec: &EncoderSpec) -> u64 {
    spec.files.iter().map(|f| f.size).sum()
}

fn read_tokenizer_files(dir: &Path) -> Result<TokenizerFiles, String> {
    let read = |name: &str| std::fs::read(dir.join(name)).map_err(|e| format!("Reading {}: {}", name, e));
    let [tokenizer, config, special, tokenizer_config] = TOKENIZER_FILES;
    Ok(TokenizerFiles {
        tokenizer_file: read(tokenizer)?,
        config_file: read(config)?,
        special_tokens_map_file: read(special)?,
        tokenizer_config_file: read(tokenizer_config)?,
    })
}

// ---------------------------------------------------------------------------------------------
// Lazily loaded sessions
// ---------------------------------------------------------------------------------------------

static EMBEDDER_SESSION: Mutex<Option<TextEmbedding>> = Mutex::new(None);
static RERANKER_SESSION: Mutex<Option<TextRerank>> = Mutex::new(None);

/// Left to choose, ONNX Runtime on macOS sends these models to CoreML, where they give the same
/// scores about six times slower (reranking 16 passages on an M5: 880 ms, against 150 ms on CPU).
const DEVICE: AutoDevicePolicy = AutoDevicePolicy::PreferCPU;

fn load_embedder() -> Result<TextEmbedding, String> {
    if !is_installed(&EMBEDDER) {
        return Err("The semantic search model is not installed.".into());
    }
    let dir = spec_dir(&EMBEDDER);
    let onnx = std::fs::read(dir.join("model.onnx")).map_err(|e| format!("Reading embedder: {}", e))?;
    let model = UserDefinedEmbeddingModel::new(onnx, read_tokenizer_files(&dir)?)
        .with_pooling(Pooling::Mean)
        .with_quantization(QuantizationMode::None);
    TextEmbedding::try_new_from_user_defined(model, InitOptionsUserDefined::new().with_max_length(512).with_auto_device(DEVICE))
        .map_err(|e| format!("Loading embedder: {}", e))
}

fn load_reranker() -> Result<TextRerank, String> {
    if !is_installed(&RERANKER) {
        return Err("The reranking model is not installed.".into());
    }
    let dir = spec_dir(&RERANKER);
    let model = UserDefinedRerankingModel::new(dir.join("model.onnx"), read_tokenizer_files(&dir)?);
    TextRerank::try_new_from_user_defined(model, RerankInitOptionsUserDefined::new().with_max_length(RERANK_MAX_TOKENS).with_auto_device(DEVICE))
        .map_err(|e| format!("Loading reranker: {}", e))
}

fn with_session<T, R>(
    slot: &Mutex<Option<T>>,
    load: fn() -> Result<T, String>,
    f: impl FnOnce(&mut T) -> Result<R, String>,
) -> Result<R, String> {
    // A panic inside ONNX Runtime poisons the lock; the session is dropped and reloaded.
    let mut guard = slot.lock().unwrap_or_else(|poisoned| {
        let mut g = poisoned.into_inner();
        *g = None;
        g
    });
    if guard.is_none() {
        *guard = Some(load()?);
    }
    match guard.as_mut() {
        Some(session) => f(session),
        None => Err("Encoder session unavailable".into()),
    }
}

/// Load whichever encoders are installed. Local only; does nothing when none are.
pub fn warm_up() {
    if is_installed(&EMBEDDER) {
        let _ = embed_query("warm up");
    }
    if is_installed(&RERANKER) {
        let _ = rerank_scores("warm up", &["warm up".to_string()]);
    }
}

/// Drop loaded sessions (after re-installing or deleting weights).
pub fn unload() {
    if let Ok(mut g) = EMBEDDER_SESSION.lock() {
        *g = None;
    }
    if let Ok(mut g) = RERANKER_SESSION.lock() {
        *g = None;
    }
}

// ---------------------------------------------------------------------------------------------
// Embedding
// ---------------------------------------------------------------------------------------------

/// Matryoshka truncation as specified for nomic-embed-text-v1.5:
/// layer-norm over the full vector, keep the first `dim` components, then L2-normalise.
pub fn matryoshka(full: &[f32], dim: usize) -> Vec<f32> {
    let n = full.len().max(1) as f32;
    let mean = full.iter().sum::<f32>() / n;
    let var = full.iter().map(|x| (x - mean).powi(2)).sum::<f32>() / n;
    let inv_std = 1.0 / (var + 1e-5).sqrt();
    let mut out: Vec<f32> = full.iter().take(dim).map(|x| (x - mean) * inv_std).collect();
    let norm = out.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        out.iter_mut().for_each(|x| *x /= norm);
    }
    out
}

fn embed_with_prefix(prefix: &str, texts: &[&str], batch_size: usize) -> Result<Vec<Vec<f32>>, String> {
    let inputs: Vec<String> = texts.iter().map(|t| format!("{}{}", prefix, t)).collect();
    let full = with_session(&EMBEDDER_SESSION, load_embedder, |m| {
        m.embed(&inputs, Some(batch_size)).map_err(|e| format!("Embedding failed: {}", e))
    })?;
    Ok(full.iter().map(|v| matryoshka(v, EMBEDDING_DIM)).collect())
}

/// Blocking: 256-dim query vector. Run off the async runtime (`spawn_blocking`).
pub fn embed_query(query: &str) -> Result<Vec<f32>, String> {
    embed_with_prefix(QUERY_PREFIX, &[query], 1)?
        .pop()
        .ok_or_else(|| "Embedding returned no vector".into())
}

/// Blocking: 256-dim passage vectors, in input order.
pub fn embed_documents(texts: &[&str], batch_size: usize) -> Result<Vec<Vec<f32>>, String> {
    embed_with_prefix(DOCUMENT_PREFIX, texts, batch_size)
}

/// The exact document inputs the CPU embedder sees: `search_document: ` + text, cut where its
/// tokenizer truncates (512 tokens). The GPU build path sends these, so long passages embed
/// identically on both runtimes.
pub fn document_inputs(texts: &[String]) -> Result<Vec<String>, String> {
    with_session(&EMBEDDER_SESSION, load_embedder, |m| {
        texts
            .iter()
            .map(|t| {
                let full = format!("{}{}", DOCUMENT_PREFIX, t);
                let enc = m.tokenizer.encode(full.as_str(), true).map_err(|e| e.to_string())?;
                let end = enc
                    .get_offsets()
                    .iter()
                    .zip(enc.get_special_tokens_mask())
                    .filter(|(_, special)| **special == 0)
                    .map(|(o, _)| o.1)
                    .max()
                    .unwrap_or(full.len());
                let mut end = end.min(full.len());
                while !full.is_char_boundary(end) {
                    end -= 1;
                }
                Ok(full[..end].to_string())
            })
            .collect()
    })
}

/// Text a passage is embedded and reranked as: its location plus its body.
pub fn passage_text(title: &str, section: &str, text: &str) -> String {
    if section.is_empty() || section == "Lead Section" {
        format!("{}\n{}", title, text)
    } else {
        format!("{} > {}\n{}", title, section, text)
    }
}

// ---------------------------------------------------------------------------------------------
// Reranking
// ---------------------------------------------------------------------------------------------

/// Query + passage token budget for the cross-encoder. Cost is linear in it; a passage's first
/// ~200 words carry its topic.
pub const RERANK_MAX_TOKENS: usize = 256;

/// Blocking: relevance probability (sigmoid of the cross-encoder logit) for each passage,
/// in input order.
pub fn rerank_scores(query: &str, passages: &[String]) -> Result<Vec<f32>, String> {
    if passages.is_empty() {
        return Ok(Vec::new());
    }
    let docs: Vec<&str> = passages.iter().map(String::as_str).collect();
    let results = with_session(&RERANKER_SESSION, load_reranker, |m| {
        m.rerank(query, &docs, false, Some(8)).map_err(|e| format!("Reranking failed: {}", e))
    })?;
    let mut scores = vec![0.0f32; passages.len()];
    for r in results {
        if let Some(slot) = scores.get_mut(r.index) {
            *slot = 1.0 / (1.0 + (-r.score).exp());
        }
    }
    Ok(scores)
}

// ---------------------------------------------------------------------------------------------
// Corpus manifest: which embedder produced the vectors in corpus.lance
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CorpusManifest {
    pub embedding_model: String,
    pub embedding_dim: usize,
    pub chunk_count: u64,
    /// Unix seconds.
    pub built_at: String,
}

pub fn manifest_path(data_dir: &Path) -> PathBuf {
    data_dir.join("corpus_manifest.json")
}

pub fn read_manifest(data_dir: &Path) -> Option<CorpusManifest> {
    let bytes = std::fs::read(manifest_path(data_dir)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub fn write_manifest(data_dir: &Path, manifest: &CorpusManifest) -> Result<(), String> {
    let json = serde_json::to_vec_pretty(manifest).map_err(|e| e.to_string())?;
    std::fs::write(manifest_path(data_dir), json).map_err(|e| e.to_string())
}

/// Dense search is only meaningful when the corpus vectors came from the embedder we have.
pub fn corpus_vectors_match(data_dir: &Path) -> bool {
    read_manifest(data_dir)
        .map(|m| m.embedding_model == EMBEDDER.id && m.embedding_dim == EMBEDDING_DIM)
        .unwrap_or(false)
}

// ---------------------------------------------------------------------------------------------
// Installation (explicit user action only)
// ---------------------------------------------------------------------------------------------

fn file_url(spec: &EncoderSpec, file: &EncoderFile) -> String {
    format!("https://huggingface.co/{}/resolve/{}/{}", spec.repo, spec.revision, file.remote)
}

/// Resolves when a download is told to stop; never, if nobody can tell it to.
pub async fn stopped(stop: &mut tokio::sync::watch::Receiver<bool>) {
    if stop.wait_for(|s| *s).await.is_err() {
        std::future::pending::<()>().await;
    }
}

/// Download any missing or incomplete files for `spec`, resuming partial ones.
/// `on_progress(done_bytes, total_bytes)` is called as data arrives. False if `stop` ended it early.
pub async fn install(spec: &EncoderSpec, mut stop: tokio::sync::watch::Receiver<bool>, on_progress: impl Fn(u64, u64)) -> Result<bool, String> {
    use futures::StreamExt;
    use tokio::io::AsyncWriteExt;

    let dir = spec_dir(spec);
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let total = total_bytes(spec);
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let mut done: u64 = 0;
    for file in spec.files {
        let target = dir.join(file.local);
        if tokio::fs::metadata(&target).await.map(|m| m.len() == file.size).unwrap_or(false) {
            done += file.size;
            on_progress(done, total);
            continue;
        }
        let part = dir.join(format!("{}.part", file.local));
        let mut written = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
        if written > file.size {
            let _ = tokio::fs::remove_file(&part).await;
            written = 0;
        }
        if written < file.size {
            let mut req = client.get(file_url(spec, file));
            if written > 0 {
                req = req.header(reqwest::header::RANGE, format!("bytes={}-", written));
            }
            let res = tokio::select! {
                r = req.send() => r.map_err(|e| format!("Download failed: {}", e))?,
                _ = stopped(&mut stop) => return Ok(false),
            };
            if !res.status().is_success() {
                return Err(format!("Download failed (HTTP {}) for {}", res.status(), file.remote));
            }
            let resumed = res.status() == reqwest::StatusCode::PARTIAL_CONTENT;
            if !resumed {
                written = 0;
            }
            let mut out = tokio::fs::OpenOptions::new()
                .create(true)
                .write(true)
                .append(resumed)
                .truncate(!resumed)
                .open(&part)
                .await
                .map_err(|e| e.to_string())?;
            let mut stream = res.bytes_stream();
            loop {
                let next = tokio::select! {
                    n = tokio::time::timeout(std::time::Duration::from_secs(60), stream.next()) => n,
                    _ = stopped(&mut stop) => {
                        out.flush().await.map_err(|e| e.to_string())?;
                        return Ok(false);
                    }
                };
                let next = match next {
                    Ok(Some(Ok(chunk))) => Ok(Some(chunk)),
                    Ok(None) => Ok(None),
                    Ok(Some(Err(e))) => Err(format!("Download interrupted: {}", e)),
                    Err(_) => Err("Download stalled (no data for 60s)".to_string()),
                };
                match next {
                    Ok(Some(chunk)) => {
                        out.write_all(&chunk).await.map_err(|e| e.to_string())?;
                        written += chunk.len() as u64;
                        on_progress(done + written, total);
                    }
                    Ok(None) => break,
                    Err(e) => {
                        let _ = out.flush().await; // trying again resumes from here
                        return Err(e);
                    }
                }
            }
            out.flush().await.map_err(|e| e.to_string())?;
        }
        if written < file.size {
            return Err("The download ended early. Try again to resume it.".into());
        }
        if written > file.size {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(format!("{} is {} bytes, expected {}", file.remote, written, file.size));
        }
        let to_check = part.clone();
        let (_, sha) = tokio::task::spawn_blocking(move || crate::library::sha256_file(&to_check)).await.map_err(|e| e.to_string())??;
        if sha != file.sha256 {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(format!("{} didn't match its published checksum. Please try again.", file.remote));
        }
        tokio::fs::rename(&part, &target).await.map_err(|e| e.to_string())?;
        done += file.size;
    }
    unload();
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matryoshka_truncates_and_normalises() {
        let full: Vec<f32> = (0..768).map(|i| (i as f32 * 0.37).sin()).collect();
        let v = matryoshka(&full, 256);
        assert_eq!(v.len(), 256);
        let norm: f32 = v.iter().map(|x| x * x).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-4);
        // Layer norm is scale invariant, so pre-scaled input gives the same vector.
        let scaled: Vec<f32> = full.iter().map(|x| x * 7.0).collect();
        let w = matryoshka(&scaled, 256);
        assert!(v.iter().zip(&w).all(|(a, b)| (a - b).abs() < 1e-4));
    }

    /// Needs the encoders installed: `cargo run --example ingest_corpus -- --install-encoders`.
    #[test]
    #[ignore]
    fn real_models_rank_relevant_text_first() {
        let q = embed_query("How do solid-state batteries fail?").unwrap();
        let docs = embed_documents(
            &[
                "Dendrites growing through the ceramic electrolyte short-circuit solid-state cells.",
                "The recipe calls for two cups of flour and a pinch of salt.",
            ],
            8,
        )
        .unwrap();
        let dot = |a: &[f32], b: &[f32]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>();
        assert!(dot(&q, &docs[0]) > dot(&q, &docs[1]));

        let scores = rerank_scores(
            "How do solid-state batteries fail?",
            &[
                "The recipe calls for two cups of flour.".to_string(),
                "Dendrites short-circuit solid-state battery cells.".to_string(),
            ],
        )
        .unwrap();
        assert!(scores[1] > scores[0]);
    }
}

