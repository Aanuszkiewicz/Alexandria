pub mod profiler;
pub mod storage;
pub mod retrieval;
pub mod sidecar;
pub mod generation;

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize)]
pub struct SearchRequest {
    pub query: String,
    pub top_k: usize,
    pub pinned_articles: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct GroundedChunkResult {
    pub chunk_id: u64,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8,
    pub text: String,
    pub rrf_score: f32,
}

#[tauri::command]
fn get_hardware_profile() -> Result<profiler::HardwareProfile, String> {
    profiler::probe_system_profile()
}

#[tauri::command]
async fn search_corpus(request: SearchRequest) -> Result<Vec<GroundedChunkResult>, String> {
    // Dual path retrieval + RRF fusion + FlashRank reranking
    retrieval::execute_hybrid_search(&request.query, request.top_k, &request.pinned_articles).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            get_hardware_profile,
            search_corpus
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
