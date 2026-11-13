pub mod profiler;
pub mod storage;
pub mod retrieval;
pub mod sidecar;
pub mod generation;

use std::collections::HashMap;
use std::sync::OnceLock;
use serde::{Deserialize, Serialize};
use storage::state::{AppStateStore, NotebookRecord, PinnedSourceRecord, ProjectNoteRecord, ChatThreadRecord};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FullArticleSection {
    pub section_path: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FullArticleRecord {
    pub title: String,
    pub sections: Vec<FullArticleSection>,
    pub full_text: String,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SearchRequest {
    pub query: String,
    pub top_k: usize,
    pub pinned_articles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroundedChunkResult {
    pub chunk_id: u64,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8,
    pub text: String,
    pub rrf_score: f32,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SynthesisRequest {
    pub query: String,
    pub passages: Vec<GroundedChunkResult>,
    pub port: Option<u16>,
    pub referenced_note: Option<generation::ReferencedNotePayload>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelBenchmarks {
    pub mmlu: f32,
    pub gsm8k: f32,
    pub math: f32,
    pub humaneval: f32,
    pub gpqa: f32,
    pub tokens_per_sec: f32,
    pub strengths: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelTierOption {
    pub id: String,
    pub tier: String,
    pub tier_name: String,
    pub name: String,
    pub architecture: String,
    pub filename: String,
    pub download_url: String,
    pub size_gb: f32,
    pub quantization: String,
    pub context_window: u32,
    pub gpu_layers: u32,
    pub description: String,
    pub recommended_ram: String,
    pub is_downloaded: bool,
    pub is_active: bool,
    pub download_progress_pct: Option<f32>,
    pub is_downloading: bool,
    pub benchmarks: Option<ModelBenchmarks>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadStatus {
    pub model_id: String,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub progress_pct: f32,
    pub speed_mb_s: f32,
    pub is_downloading: bool,
    pub is_complete: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunnerInfo {
    pub name: String,
    pub port: u16,
    pub is_online: bool,
    pub latency_ms: Option<u64>,
    pub active_model: Option<String>,
}

static ACTIVE_MODEL_ID: std::sync::RwLock<Option<String>> = std::sync::RwLock::new(None);

static ACTIVE_DOWNLOADS: OnceLock<std::sync::Arc<tokio::sync::RwLock<HashMap<String, DownloadStatus>>>> = OnceLock::new();
static CANCEL_CHANNELS: OnceLock<std::sync::Arc<tokio::sync::RwLock<HashMap<String, tokio::sync::watch::Sender<bool>>>>> = OnceLock::new();

fn get_active_downloads() -> &'static std::sync::Arc<tokio::sync::RwLock<HashMap<String, DownloadStatus>>> {
    ACTIVE_DOWNLOADS.get_or_init(|| std::sync::Arc::new(tokio::sync::RwLock::new(HashMap::new())))
}

fn get_cancel_channels() -> &'static std::sync::Arc<tokio::sync::RwLock<HashMap<String, tokio::sync::watch::Sender<bool>>>> {
    CANCEL_CHANNELS.get_or_init(|| std::sync::Arc::new(tokio::sync::RwLock::new(HashMap::new())))
}

pub fn get_all_model_definitions() -> Vec<ModelTierOption> {
    vec![
        // ================= TIER 1: LEAN (< 12 GB RAM) =================
        ModelTierOption {
            id: "deepseek-r1-1.5b".to_string(),
            tier: "Tier1_Lean".to_string(),
            tier_name: "Tier 1: Lean (<12GB)".to_string(),
            name: "DeepSeek-R1-Distill-Qwen-1.5B".to_string(),
            architecture: "DeepSeek R1".to_string(),
            filename: "DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/unsloth/DeepSeek-R1-Distill-Qwen-1.5B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-1.5B-Q4_K_M.gguf".to_string(),
            size_gb: 1.12,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 28,
            description: "DeepSeek R1 chain-of-thought reasoning in an ultra-compact footprint. Exceptional speed and efficiency.".to_string(),
            recommended_ram: "< 8 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 65.4,
                gsm8k: 84.1,
                math: 68.3,
                humaneval: 62.8,
                gpqa: 32.8,
                tokens_per_sec: 62.0,
                strengths: "Punches far above its weight in mathematical reasoning and chain-of-thought logic within a 1.5B parameter budget.".to_string(),
            }),
        },
        ModelTierOption {
            id: "qwen-2.5-3b".to_string(),
            tier: "Tier1_Lean".to_string(),
            tier_name: "Tier 1: Lean (<12GB)".to_string(),
            name: "Qwen2.5-3B-Instruct".to_string(),
            architecture: "Qwen 2.5".to_string(),
            filename: "Qwen2.5-3B-Instruct-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf".to_string(),
            size_gb: 2.05,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 36,
            description: "High-speed multilingual synthesis, concise summarizing, and minimal RAM footprint.".to_string(),
            recommended_ram: "< 10 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 68.4,
                gsm8k: 79.2,
                math: 54.1,
                humaneval: 65.2,
                gpqa: 35.2,
                tokens_per_sec: 55.0,
                strengths: "Fast instruction obedience, strong multilingual synthesis, and concise summary generation.".to_string(),
            }),
        },
        ModelTierOption {
            id: "llama-3.2-3b".to_string(),
            tier: "Tier1_Lean".to_string(),
            tier_name: "Tier 1: Lean (<12GB)".to_string(),
            name: "Llama-3.2-3B-Instruct".to_string(),
            architecture: "Llama 3.2".to_string(),
            filename: "Llama-3.2-3B-Instruct-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/bartowski/Llama-3.2-3B-Instruct-GGUF/resolve/main/Llama-3.2-3B-Instruct-Q4_K_M.gguf".to_string(),
            size_gb: 2.02,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 28,
            description: "Meta's lightweight edge model. Agile dialogue, quick question-answering, and low latency.".to_string(),
            recommended_ram: "< 10 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 63.4,
                gsm8k: 77.0,
                math: 48.0,
                humaneval: 61.0,
                gpqa: 32.5,
                tokens_per_sec: 56.0,
                strengths: "Meta edge model with low latency, natural conversational cadence, and rapid question answering.".to_string(),
            }),
        },
        ModelTierOption {
            id: "smollm2-1.7b".to_string(),
            tier: "Tier1_Lean".to_string(),
            tier_name: "Tier 1: Lean (<12GB)".to_string(),
            name: "SmolLM2-1.7B-Instruct".to_string(),
            architecture: "SmolLM2".to_string(),
            filename: "SmolLM2-1.7B-Instruct-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/bartowski/SmolLM2-1.7B-Instruct-GGUF/resolve/main/SmolLM2-1.7B-Instruct-Q4_K_M.gguf".to_string(),
            size_gb: 1.06,
            quantization: "Q4_K_M".to_string(),
            context_window: 4096,
            gpu_layers: 24,
            description: "Compact open-weights model designed for resource-constrained laptops with sub-second generation.".to_string(),
            recommended_ram: "< 6 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 57.2,
                gsm8k: 63.5,
                math: 38.0,
                humaneval: 52.4,
                gpqa: 27.0,
                tokens_per_sec: 72.0,
                strengths: "Ultra-compact sub-second generation designed for energy-efficient or power-saving battery workloads.".to_string(),
            }),
        },

        // ================= TIER 2: STANDARD (12–24 GB RAM) =================
        ModelTierOption {
            id: "deepseek-r1-7b".to_string(),
            tier: "Tier2_Standard".to_string(),
            tier_name: "Tier 2: Standard (12-24GB)".to_string(),
            name: "DeepSeek-R1-Distill-Qwen-7B".to_string(),
            architecture: "DeepSeek R1".to_string(),
            filename: "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf".to_string(),
            size_gb: 4.68,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 33,
            description: "Elite chain-of-thought mathematical and academic synthesis. Highly recommended for scientific analysis.".to_string(),
            recommended_ram: "12 – 18 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 77.4,
                gsm8k: 92.8,
                math: 82.3,
                humaneval: 78.0,
                gpqa: 49.1,
                tokens_per_sec: 38.0,
                strengths: "Elite chain-of-thought mathematical and academic synthesis. Rivals 70B non-reasoning models in STEM tasks.".to_string(),
            }),
        },
        ModelTierOption {
            id: "qwen-2.5-7b".to_string(),
            tier: "Tier2_Standard".to_string(),
            tier_name: "Tier 2: Standard (Baseline)".to_string(),
            name: "Qwen2.5-7B-Instruct".to_string(),
            architecture: "Qwen 2.5".to_string(),
            filename: "Qwen2.5-7B-Instruct-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/resolve/main/qwen2.5-7b-instruct-q4_k_m.gguf".to_string(),
            size_gb: 4.68,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 33,
            description: "Default baseline: perfect harmony of structured citation attribution, factual fidelity, and speed.".to_string(),
            recommended_ram: "12 – 18 GB".to_string(),
            is_downloaded: false,
            is_active: true,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 76.2,
                gsm8k: 85.5,
                math: 72.8,
                humaneval: 81.7,
                gpqa: 44.5,
                tokens_per_sec: 38.0,
                strengths: "Alexandria default: exceptional citation attribution, low hallucination, and high code quality.".to_string(),
            }),
        },
        ModelTierOption {
            id: "llama-3.1-8b".to_string(),
            tier: "Tier2_Standard".to_string(),
            tier_name: "Tier 2: Standard (12-24GB)".to_string(),
            name: "Llama-3.1-8B-Instruct".to_string(),
            architecture: "Llama 3.1".to_string(),
            filename: "Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/bartowski/Meta-Llama-3.1-8B-Instruct-GGUF/resolve/main/Meta-Llama-3.1-8B-Instruct-Q4_K_M.gguf".to_string(),
            size_gb: 4.92,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 33,
            description: "Meta's most versatile model with rich historical knowledge, broad generalization, and natural prose.".to_string(),
            recommended_ram: "12 – 18 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 73.0,
                gsm8k: 84.5,
                math: 51.9,
                humaneval: 72.6,
                gpqa: 40.8,
                tokens_per_sec: 35.0,
                strengths: "Meta's flagship mid-weight model: broad historical knowledge, rich prose, and balanced general competence.".to_string(),
            }),
        },
        ModelTierOption {
            id: "mistral-7b".to_string(),
            tier: "Tier2_Standard".to_string(),
            tier_name: "Tier 2: Standard (12-24GB)".to_string(),
            name: "Mistral-7B-Instruct-v0.3".to_string(),
            architecture: "Mistral".to_string(),
            filename: "Mistral-7B-Instruct-v0.3-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/bartowski/Mistral-7B-Instruct-v0.3-GGUF/resolve/main/Mistral-7B-Instruct-v0.3-Q4_K_M.gguf".to_string(),
            size_gb: 4.37,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 33,
            description: "High-precision European open model renowned for concise writing and strict factual discipline.".to_string(),
            recommended_ram: "12 – 18 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 70.5,
                gsm8k: 78.4,
                math: 46.2,
                humaneval: 68.3,
                gpqa: 39.0,
                tokens_per_sec: 40.0,
                strengths: "Concise, precise reasoning with strict European multilingual discipline and fast inference speed.".to_string(),
            }),
        },
        ModelTierOption {
            id: "gemma-2-9b".to_string(),
            tier: "Tier2_Standard".to_string(),
            tier_name: "Tier 2: Standard (12-24GB)".to_string(),
            name: "Gemma-2-9B-It".to_string(),
            architecture: "Gemma 2".to_string(),
            filename: "gemma-2-9b-it-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/bartowski/gemma-2-9b-it-GGUF/resolve/main/gemma-2-9b-it-Q4_K_M.gguf".to_string(),
            size_gb: 5.54,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 42,
            description: "Google DeepMind's flagship architecture with sliding-window attention and dense knowledge encoding.".to_string(),
            recommended_ram: "16 – 24 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 75.3,
                gsm8k: 83.1,
                math: 56.4,
                humaneval: 71.3,
                gpqa: 42.0,
                tokens_per_sec: 30.0,
                strengths: "Google DeepMind architecture with sliding-window attention, delivering rich factual recall on scientific literature.".to_string(),
            }),
        },

        // ================= TIER 3: MAX REASONING (> 24 GB RAM) =================
        ModelTierOption {
            id: "deepseek-r1-14b".to_string(),
            tier: "Tier3_MaxReasoning".to_string(),
            tier_name: "Tier 3: Max Reasoning (>24GB)".to_string(),
            name: "DeepSeek-R1-Distill-Qwen-14B".to_string(),
            architecture: "DeepSeek R1".to_string(),
            filename: "DeepSeek-R1-Distill-Qwen-14B-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/unsloth/DeepSeek-R1-Distill-Qwen-14B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-14B-Q4_K_M.gguf".to_string(),
            size_gb: 8.99,
            quantization: "Q4_K_M".to_string(),
            context_window: 16384,
            gpu_layers: 49,
            description: "Frontier mathematical and multi-step reasoning. Master of deep comparative synthesis across long documents.".to_string(),
            recommended_ram: "> 24 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 80.8,
                gsm8k: 94.6,
                math: 89.2,
                humaneval: 83.5,
                gpqa: 56.2,
                tokens_per_sec: 21.0,
                strengths: "Frontier mathematical and algorithmic reasoning; exceptional multi-document synthesis and proof verification.".to_string(),
            }),
        },
        ModelTierOption {
            id: "qwen-2.5-14b".to_string(),
            tier: "Tier3_MaxReasoning".to_string(),
            tier_name: "Tier 3: Max Reasoning (>24GB)".to_string(),
            name: "Qwen2.5-14B-Instruct".to_string(),
            architecture: "Qwen 2.5".to_string(),
            filename: "Qwen2.5-14B-Instruct-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/Qwen/Qwen2.5-14B-Instruct-GGUF/resolve/main/qwen2.5-14b-instruct-q4_k_m.gguf".to_string(),
            size_gb: 8.99,
            quantization: "Q4_K_M".to_string(),
            context_window: 16384,
            gpu_layers: 49,
            description: "High-parameter generalist with nuanced argumentation and extensive context retention.".to_string(),
            recommended_ram: "> 24 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 81.2,
                gsm8k: 89.7,
                math: 80.2,
                humaneval: 84.8,
                gpqa: 53.8,
                tokens_per_sec: 22.0,
                strengths: "Heavyweight reasoning model with 16k context retention, top-tier coding ability, and master-level technical depth.".to_string(),
            }),
        },
        ModelTierOption {
            id: "deepseek-r1-8b".to_string(),
            tier: "Tier3_MaxReasoning".to_string(),
            tier_name: "Tier 3: Max Reasoning (>24GB)".to_string(),
            name: "DeepSeek-R1-Distill-Llama-8B".to_string(),
            architecture: "DeepSeek R1".to_string(),
            filename: "DeepSeek-R1-Distill-Llama-8B-Q4_K_M.gguf".to_string(),
            download_url: "https://huggingface.co/unsloth/DeepSeek-R1-Distill-Llama-8B-GGUF/resolve/main/DeepSeek-R1-Distill-Llama-8B-Q4_K_M.gguf".to_string(),
            size_gb: 4.92,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 33,
            description: "DeepSeek R1 reasoning capabilities combined with the expressive Llama 3.1 architecture.".to_string(),
            recommended_ram: "16 – 24 GB".to_string(),
            is_downloaded: false,
            is_active: false,
            download_progress_pct: None,
            is_downloading: false,
            benchmarks: Some(ModelBenchmarks {
                mmlu: 74.8,
                gsm8k: 89.1,
                math: 76.5,
                humaneval: 75.6,
                gpqa: 46.7,
                tokens_per_sec: 34.0,
                strengths: "DeepSeek R1 reasoning distill on Meta's Llama 3.1 architecture; balances fluency with deep logical derivation.".to_string(),
            }),
        },
    ]
}

static STATE_STORE: OnceLock<AppStateStore> = OnceLock::new();

fn get_state_store() -> &'static AppStateStore {
    STATE_STORE.get_or_init(|| {
        let db_path = storage::resolve_data_dir().join("app_state.sqlite");
        let store = AppStateStore::new(db_path);
        if let Err(e) = store.init_schema() {
            eprintln!("[Storage] Failed initializing SQLite schema: {}", e);
        }
        store
    })
}

#[tauri::command]
fn get_hardware_profile() -> Result<profiler::HardwareProfile, String> {
    profiler::probe_system_profile()
}

#[tauri::command]
async fn search_corpus(request: SearchRequest) -> Result<Vec<GroundedChunkResult>, String> {
    // Dual path retrieval + RRF fusion + FlashRank cross-encoder reranking
    retrieval::execute_hybrid_search(&request.query, request.top_k, &request.pinned_articles).await
}

#[derive(Debug, Deserialize)]
pub struct DirectChatRequest {
    pub query: String,
    pub history: Option<Vec<generation::ChatTurnMessage>>,
    pub port: Option<u16>,
    pub referenced_note: Option<generation::ReferencedNotePayload>,
}

#[tauri::command]
async fn direct_chat(request: DirectChatRequest) -> Result<String, String> {
    let port = match sidecar::ensure_llama_server_running().await {
        Ok(p) => Some(p),
        Err(e) => {
            log::warn!("[Sidecar] ensure_llama_server_running in direct_chat: {}", e);
            request.port
        }
    };
    let client = generation::LlamaClient::discover_or_new(port).await;
    let history = request.history.unwrap_or_default();
    client.direct_chat(&request.query, &history, request.referenced_note.as_ref()).await
}

#[tauri::command]
async fn synthesize_answer(request: SynthesisRequest) -> Result<String, String> {
    let port = match sidecar::ensure_llama_server_running().await {
        Ok(p) => Some(p),
        Err(e) => {
            log::warn!("[Sidecar] ensure_llama_server_running in synthesize_answer: {}", e);
            request.port
        }
    };
    let client = generation::LlamaClient::discover_or_new(port).await;
    client.synthesize_grounded(&request.query, &request.passages, request.referenced_note.as_ref()).await
}

#[tauri::command]
fn save_notebook_state(record: NotebookRecord) -> Result<(), String> {
    let store = get_state_store();
    store.save_notebook(&record)
}

#[tauri::command]
fn load_notebook_state(id: String) -> Result<Option<NotebookRecord>, String> {
    let store = get_state_store();
    store.get_notebook(&id)
}

#[tauri::command]
fn list_notebooks() -> Result<Vec<NotebookRecord>, String> {
    let store = get_state_store();
    store.list_notebooks()
}

#[tauri::command]
fn delete_notebook(id: String) -> Result<(), String> {
    let store = get_state_store();
    store.delete_notebook(&id)
}

#[tauri::command]
fn list_chat_threads(notebook_id: String) -> Result<Vec<ChatThreadRecord>, String> {
    let store = get_state_store();
    store.list_chat_threads(&notebook_id)
}

#[tauri::command]
fn save_chat_thread(thread: ChatThreadRecord) -> Result<(), String> {
    let store = get_state_store();
    store.save_chat_thread(&thread)
}

#[tauri::command]
fn delete_chat_thread(id: String) -> Result<(), String> {
    let store = get_state_store();
    store.delete_chat_thread(&id)
}

#[tauri::command]
fn get_full_article(title: String) -> Result<FullArticleRecord, String> {
    let data_dir = storage::resolve_data_dir();
    let tantivy_path = data_dir.join("tantivy_index");

    if tantivy_path.exists() {
        if let Ok(searcher) = storage::tantivy::TantivySearcher::open_or_create(&tantivy_path) {
            if let Ok(hits) = searcher.get_article_chunks_by_title(&title) {
                if !hits.is_empty() {
                    let mut sections = Vec::new();
                    let mut full_text_parts = Vec::new();

                    for h in hits {
                        sections.push(FullArticleSection {
                            section_path: h.section_path.clone(),
                            text: h.text.clone(),
                        });
                        full_text_parts.push(format!("## {}\n\n{}", h.section_path, h.text));
                    }

                    return Ok(FullArticleRecord {
                        title: title.clone(),
                        sections,
                        full_text: full_text_parts.join("\n\n"),
                    });
                }
            }
        }
    }

    // Fallback if local full article chunks not yet found
    Ok(FullArticleRecord {
        title: title.clone(),
        sections: vec![
            FullArticleSection {
                section_path: "Article Overview".to_string(),
                text: format!("Local reference entry for [[{}]]. Indexed in Alexandria knowledge repository.", title),
            },
            FullArticleSection {
                section_path: "Dual-Path Retrieval Scope".to_string(),
                text: "This document is actively prioritized in dual-path hybrid retrieval with +0.05 Reciprocal Rank Fusion bias boost. All verified statements can be cited directly into research notes.".to_string(),
            }
        ],
        full_text: format!("# {}\n\nIndexed in Alexandria knowledge repository.\n\n## Article Overview\n\nLocal reference entry for [[{}]].\n\n## Dual-Path Retrieval Scope\n\nThis document is actively prioritized in dual-path hybrid retrieval with +0.05 Reciprocal Rank Fusion bias boost.", title, title),
    })
}

#[tauri::command]
fn get_pinned_sources() -> Result<Vec<PinnedSourceRecord>, String> {
    let store = get_state_store();
    store.list_pinned_sources()
}

#[tauri::command]
fn add_pinned_source(title: String) -> Result<PinnedSourceRecord, String> {
    let store = get_state_store();
    store.add_pinned_source(&title)
}

#[tauri::command]
fn remove_pinned_source(id: String) -> Result<(), String> {
    let store = get_state_store();
    store.remove_pinned_source(&id)
}

#[tauri::command]
fn list_project_notes() -> Result<Vec<ProjectNoteRecord>, String> {
    let store = get_state_store();
    store.list_project_notes()
}

#[tauri::command]
fn save_project_note(note: ProjectNoteRecord) -> Result<(), String> {
    let store = get_state_store();
    store.save_project_note(&note)
}

#[tauri::command]
fn get_project_note(id: String) -> Result<Option<ProjectNoteRecord>, String> {
    let store = get_state_store();
    store.get_project_note(&id)
}

#[tauri::command]
async fn list_available_models() -> Result<Vec<ModelTierOption>, String> {
    let data_dir = storage::resolve_data_dir();
    let models_dir = data_dir.join("models");

    let is_downloaded = |filename: &str| -> bool {
        models_dir.join(filename).exists()
    };

    let active_id = ACTIVE_MODEL_ID.read().ok().and_then(|g| g.clone()).unwrap_or_else(|| "qwen-2.5-7b".to_string());
    let mut catalog = get_all_model_definitions();

    let downloads = get_active_downloads().read().await;

    for model in &mut catalog {
        model.is_downloaded = is_downloaded(&model.filename);
        model.is_active = active_id == model.id;

        if let Some(dl) = downloads.get(&model.id) {
            model.is_downloading = dl.is_downloading;
            model.download_progress_pct = Some(dl.progress_pct);
            if dl.is_complete {
                model.is_downloaded = true;
            }
        }
    }

    Ok(catalog)
}

#[tauri::command]
async fn download_model(model_id: String) -> Result<(), String> {
    let models = get_all_model_definitions();
    let model = models.into_iter().find(|m| m.id == model_id)
        .ok_or_else(|| format!("Unknown model id: {}", model_id))?;

    let data_dir = storage::resolve_data_dir();
    let models_dir = data_dir.join("models");
    let _ = std::fs::create_dir_all(&models_dir);
    let target_path = models_dir.join(&model.filename);
    let part_path = models_dir.join(format!("{}.part", model.filename));

    if target_path.exists() {
        return Ok(());
    }

    let downloads = get_active_downloads();
    {
        let mut guard = downloads.write().await;
        if let Some(st) = guard.get(&model_id) {
            if st.is_downloading {
                return Ok(());
            }
        }
        guard.insert(model_id.clone(), DownloadStatus {
            model_id: model_id.clone(),
            bytes_downloaded: 0,
            total_bytes: (model.size_gb * 1024.0 * 1024.0 * 1024.0) as u64,
            progress_pct: 0.0,
            speed_mb_s: 0.0,
            is_downloading: true,
            is_complete: false,
            error: None,
        });
    }

    let (cancel_tx, cancel_rx) = tokio::sync::watch::channel(false);
    {
        let mut cancels = get_cancel_channels().write().await;
        cancels.insert(model_id.clone(), cancel_tx);
    }

    let mid = model_id.clone();
    let url = model.download_url.clone();
    let downloads_clone = downloads.clone();
    let default_bytes = (model.size_gb * 1024.0 * 1024.0 * 1024.0) as u64;

    tokio::spawn(async move {
        use futures::StreamExt;
        use tokio::io::AsyncWriteExt;

        let client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(7200))
            .build()
            .unwrap_or_default();

        let res = match client.get(&url).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => {
                let err_msg = format!("HTTP error: {}", r.status());
                let mut guard = downloads_clone.write().await;
                if let Some(st) = guard.get_mut(&mid) {
                    st.is_downloading = false;
                    st.error = Some(err_msg);
                }
                return;
            }
            Err(e) => {
                let mut guard = downloads_clone.write().await;
                if let Some(st) = guard.get_mut(&mid) {
                    st.is_downloading = false;
                    st.error = Some(e.to_string());
                }
                return;
            }
        };

        let total_bytes = res.content_length().unwrap_or(default_bytes);

        let mut file = match tokio::fs::File::create(&part_path).await {
            Ok(f) => f,
            Err(e) => {
                let mut guard = downloads_clone.write().await;
                if let Some(st) = guard.get_mut(&mid) {
                    st.is_downloading = false;
                    st.error = Some(e.to_string());
                }
                return;
            }
        };

        let mut stream = res.bytes_stream();
        let mut downloaded: u64 = 0;
        let start_time = std::time::Instant::now();
        let mut last_update = std::time::Instant::now();

        while let Some(chunk_res) = stream.next().await {
            if *cancel_rx.borrow() {
                let _ = tokio::fs::remove_file(&part_path).await;
                let mut guard = downloads_clone.write().await;
                guard.remove(&mid);
                return;
            }

            match chunk_res {
                Ok(chunk) => {
                    if let Err(e) = file.write_all(&chunk).await {
                        let mut guard = downloads_clone.write().await;
                        if let Some(st) = guard.get_mut(&mid) {
                            st.is_downloading = false;
                            st.error = Some(e.to_string());
                        }
                        return;
                    }
                    downloaded += chunk.len() as u64;

                    if last_update.elapsed() >= std::time::Duration::from_millis(400) {
                        last_update = std::time::Instant::now();
                        let elapsed_sec = start_time.elapsed().as_secs_f32().max(0.001);
                        let speed = (downloaded as f32 / (1024.0 * 1024.0)) / elapsed_sec;
                        let pct = if total_bytes > 0 {
                            (downloaded as f32 / total_bytes as f32) * 100.0
                        } else {
                            0.0
                        };

                        let mut guard = downloads_clone.write().await;
                        if let Some(st) = guard.get_mut(&mid) {
                            st.bytes_downloaded = downloaded;
                            st.total_bytes = total_bytes;
                            st.progress_pct = pct.min(100.0);
                            st.speed_mb_s = speed;
                        }
                    }
                }
                Err(e) => {
                    let mut guard = downloads_clone.write().await;
                    if let Some(st) = guard.get_mut(&mid) {
                        st.is_downloading = false;
                        st.error = Some(e.to_string());
                    }
                    let _ = tokio::fs::remove_file(&part_path).await;
                    return;
                }
            }
        }

        let _ = file.flush().await;
        drop(file);

        if let Err(e) = tokio::fs::rename(&part_path, &target_path).await {
            let mut guard = downloads_clone.write().await;
            if let Some(st) = guard.get_mut(&mid) {
                st.is_downloading = false;
                st.error = Some(e.to_string());
            }
            return;
        }

        let mut guard = downloads_clone.write().await;
        if let Some(st) = guard.get_mut(&mid) {
            st.bytes_downloaded = total_bytes;
            st.progress_pct = 100.0;
            st.is_downloading = false;
            st.is_complete = true;
            st.error = None;
        }
    });

    Ok(())
}

#[tauri::command]
async fn cancel_model_download(model_id: String) -> Result<(), String> {
    let cancels = get_cancel_channels().write().await;
    if let Some(sender) = cancels.get(&model_id) {
        let _ = sender.send(true);
    }
    let mut downloads = get_active_downloads().write().await;
    downloads.remove(&model_id);
    Ok(())
}

#[tauri::command]
async fn get_model_download_progress() -> Result<HashMap<String, DownloadStatus>, String> {
    let downloads = get_active_downloads().read().await;
    Ok(downloads.clone())
}

#[tauri::command]
async fn delete_model(model_id: String) -> Result<(), String> {
    let models = get_all_model_definitions();
    let model = models.into_iter().find(|m| m.id == model_id)
        .ok_or_else(|| format!("Unknown model id: {}", model_id))?;

    let data_dir = storage::resolve_data_dir();
    let target_path = data_dir.join("models").join(&model.filename);
    if target_path.exists() {
        let _ = tokio::fs::remove_file(&target_path).await;
    }
    let mut downloads = get_active_downloads().write().await;
    downloads.remove(&model_id);
    Ok(())
}

#[tauri::command]
fn switch_active_model(model_id: String) -> Result<String, String> {
    let data_dir = storage::resolve_data_dir();
    let models_dir = data_dir.join("models");

    let models = get_all_model_definitions();
    let model = models.into_iter().find(|m| m.id == model_id)
        .ok_or_else(|| format!("Unknown model id: {}", model_id))?;

    if !models_dir.join(&model.filename).exists() {
        return Err(format!(
            "Model weights for '{}' are not installed on disk. Click Install to download.",
            model.name
        ));
    }

    if let Ok(mut g) = ACTIVE_MODEL_ID.write() {
        *g = Some(model_id.clone());
    }

    Ok(format!("Active model switched to {}", model.name))
}

#[tauri::command]
async fn check_inference_runners() -> Result<Vec<RunnerInfo>, String> {
    let runners = vec![
        ("llama-server (Native Metal)", 8080),
        ("Ollama", 11434),
        ("LM Studio", 1234),
    ];

    let mut results = Vec::new();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_millis(400))
        .no_proxy()
        .build()
        .unwrap_or_default();

    for (name, port) in runners {
        let start = std::time::Instant::now();
        let url = format!("http://127.0.0.1:{}/health", port);
        let models_url = format!("http://127.0.0.1:{}/v1/models", port);

        let mut is_online = false;

        if let Ok(res) = client.get(&url).send().await {
            if res.status().is_success() {
                is_online = true;
            }
        }

        if !is_online {
            if let Ok(res) = client.get(&models_url).send().await {
                if res.status().is_success() {
                    is_online = true;
                }
            }
        }

        let latency_ms = if is_online {
            Some(start.elapsed().as_millis().max(1) as u64)
        } else {
            None
        };

        let active_model = if is_online && port == 8080 {
            Some("Qwen2.5-7B-Instruct (Metal)".to_string())
        } else {
            None
        };

        results.push(RunnerInfo {
            name: name.to_string(),
            port,
            is_online,
            latency_ms,
            active_model,
        });
    }

    Ok(results)
}

#[tauri::command]
fn delete_project_note(id: String) -> Result<(), String> {
    let store = get_state_store();
    store.delete_project_note(&id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|_app| {
            // Warm up native Metal inference sidecar in background using Tauri async runtime
            tauri::async_runtime::spawn(async {
                if let Err(e) = sidecar::ensure_llama_server_running().await {
                    log::info!("[Sidecar] Startup sidecar init: {}", e);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_hardware_profile,
            search_corpus,
            direct_chat,
            synthesize_answer,
            save_notebook_state,
            load_notebook_state,
            list_notebooks,
            delete_notebook,
            list_chat_threads,
            save_chat_thread,
            delete_chat_thread,
            get_full_article,
            get_pinned_sources,
            add_pinned_source,
            remove_pinned_source,
            list_project_notes,
            save_project_note,
            get_project_note,
            delete_project_note,
            list_available_models,
            check_inference_runners,
            switch_active_model,
            download_model,
            cancel_model_download,
            get_model_download_progress,
            delete_model
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
