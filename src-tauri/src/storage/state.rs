use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotebookRecord {
    pub id: String,
    pub title: String,
    pub content: String,
    pub created_at: i64,
    pub updated_at: i64,
}

pub struct AppStateStore {
    db_path: std::path::PathBuf,
}

impl AppStateStore {
    pub fn new(db_path: std::path::PathBuf) -> Self {
        Self { db_path }
    }
}
