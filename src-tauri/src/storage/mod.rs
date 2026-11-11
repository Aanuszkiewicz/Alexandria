pub mod lance;
pub mod tantivy;
pub mod state;

pub use lance::WikiChunkRecord;

use std::path::PathBuf;

/// Authoritatively resolves the data directory containing corpus.lance, tantivy_index, and app_state.sqlite.
/// Ensures database operations never write to src-tauri/ during development, preventing dev server hot-reload loops.
pub fn resolve_data_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("NOTEBOOK_DATA_DIR") {
        let p = PathBuf::from(custom);
        if p.exists() {
            return p;
        }
    }

    // 1. If running under `cargo run` inside `src-tauri/`, the project data directory is `../data`
    let parent_data = PathBuf::from("../data");
    if parent_data.exists() {
        return parent_data;
    }

    // 2. If running from repository root (or bundled release), the data directory is `./data`
    let local_data = PathBuf::from("data");
    if local_data.exists() {
        return local_data;
    }

    // 3. Fallback: if parent has src-tauri or Cargo.toml indicates we are inside src-tauri
    if std::path::Path::new("../src-tauri").exists() || std::path::Path::new("tauri.conf.json").exists() {
        let _ = std::fs::create_dir_all(&parent_data);
        parent_data
    } else {
        let _ = std::fs::create_dir_all(&local_data);
        local_data
    }
}
