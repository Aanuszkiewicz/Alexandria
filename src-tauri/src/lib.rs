pub mod profiler;
pub mod storage;
pub mod retrieval;
pub mod sidecar;
pub mod generation;

use std::sync::OnceLock;
use serde::{Deserialize, Serialize};
use storage::state::{AppStateStore, NotebookRecord, PinnedSourceRecord, ProjectNoteRecord};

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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelTierOption {
    pub id: String,
    pub tier: String,
    pub tier_name: String,
    pub name: String,
    pub filename: String,
    pub size_gb: f32,
    pub quantization: String,
    pub context_window: u32,
    pub gpu_layers: u32,
    pub description: String,
    pub recommended_ram: String,
    pub is_downloaded: bool,
    pub is_active: bool,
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

#[tauri::command]
async fn synthesize_answer(request: SynthesisRequest) -> Result<String, String> {
    // Automatically ensure native Metal inference sidecar is running if local model exists
    if let Err(e) = sidecar::ensure_llama_server_running().await {
        log::info!("[Sidecar] ensure_llama_server_running: {}", e);
    }
    let client = generation::LlamaClient::discover_or_new(request.port).await;
    client.synthesize_grounded(&request.query, &request.passages).await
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
fn list_available_models() -> Result<Vec<ModelTierOption>, String> {
    let data_dir = storage::resolve_data_dir();
    let models_dir = data_dir.join("models");

    let is_downloaded = |filename: &str| -> bool {
        models_dir.join(filename).exists()
    };

    let active_id = ACTIVE_MODEL_ID.read().ok().and_then(|g| g.clone()).unwrap_or_else(|| "qwen-2.5-7b".to_string());

    Ok(vec![
        ModelTierOption {
            id: "llama-3.2-3b".to_string(),
            tier: "Tier1_Lean".to_string(),
            tier_name: "Tier 1: Lean".to_string(),
            name: "Llama-3.2-3B-Instruct".to_string(),
            filename: "Llama-3.2-3B-Instruct-Q4_K_M.gguf".to_string(),
            size_gb: 2.2,
            quantization: "Q4_K_M".to_string(),
            context_window: 4096,
            gpu_layers: 28,
            description: "Ultra-low memory footprint for machines with < 10 GB available RAM. Fast latency.".to_string(),
            recommended_ram: "< 10 GB".to_string(),
            is_downloaded: is_downloaded("Llama-3.2-3B-Instruct-Q4_K_M.gguf"),
            is_active: active_id == "llama-3.2-3b",
        },
        ModelTierOption {
            id: "qwen-2.5-7b".to_string(),
            tier: "Tier2_Standard".to_string(),
            tier_name: "Tier 2: Standard (Baseline)".to_string(),
            name: "Qwen2.5-7B-Instruct".to_string(),
            filename: "Qwen2.5-7B-Instruct-Q4_K_M.gguf".to_string(),
            size_gb: 4.68,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 33,
            description: "Optimal balance of deep reasoning, precise citation grounding, and speed on 16GB Apple Silicon.".to_string(),
            recommended_ram: "10 – 18 GB".to_string(),
            is_downloaded: is_downloaded("Qwen2.5-7B-Instruct-Q4_K_M.gguf"),
            is_active: active_id == "qwen-2.5-7b",
        },
        ModelTierOption {
            id: "qwen-2.5-14b".to_string(),
            tier: "Tier3_MaxReasoning".to_string(),
            tier_name: "Tier 3: Max Reasoning".to_string(),
            name: "Qwen2.5-14B-Instruct".to_string(),
            filename: "Qwen2.5-14B-Instruct-Q4_K_M.gguf".to_string(),
            size_gb: 8.5,
            quantization: "Q4_K_M".to_string(),
            context_window: 8192,
            gpu_layers: 49,
            description: "Maximum reasoning capability for high-memory workstations (> 18 GB RAM or 16GB+ VRAM).".to_string(),
            recommended_ram: "> 18 GB".to_string(),
            is_downloaded: is_downloaded("Qwen2.5-14B-Instruct-Q4_K_M.gguf"),
            is_active: active_id == "qwen-2.5-14b",
        },
    ])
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
fn switch_active_model(model_id: String) -> Result<String, String> {
    let data_dir = storage::resolve_data_dir();
    let models_dir = data_dir.join("models");

    let filename = match model_id.as_str() {
        "llama-3.2-3b" => "Llama-3.2-3B-Instruct-Q4_K_M.gguf",
        "qwen-2.5-7b" => "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
        "qwen-2.5-14b" => "Qwen2.5-14B-Instruct-Q4_K_M.gguf",
        _ => return Err(format!("Unknown model id: {}", model_id)),
    };

    if !models_dir.join(filename).exists() {
        return Err(format!(
            "Model weights for '{}' are not installed on disk. Please place '{}' in data/models/.",
            model_id, filename
        ));
    }

    if let Ok(mut g) = ACTIVE_MODEL_ID.write() {
        *g = Some(model_id.clone());
    }

    Ok(format!("Active model switched to {}", model_id))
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
            synthesize_answer,
            save_notebook_state,
            load_notebook_state,
            get_pinned_sources,
            add_pinned_source,
            remove_pinned_source,
            list_project_notes,
            save_project_note,
            get_project_note,
            delete_project_note,
            list_available_models,
            check_inference_runners,
            switch_active_model
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
