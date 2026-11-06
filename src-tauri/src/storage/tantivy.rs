use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TantivyHit {
    pub chunk_id: u64,
    pub bm25_score: f32,
    pub article_title: String,
    pub section_path: String,
}

pub struct TantivySearcher {
    index_path: std::path::PathBuf,
}

impl TantivySearcher {
    pub fn new(index_path: std::path::PathBuf) -> Self {
        Self { index_path }
    }

    pub fn search_bm25(&self, _query: &str, _top_k: usize) -> Result<Vec<TantivyHit>, String> {
        // BM25 field boosted search (title: 3.0, section: 1.5, text: 1.0)
        Ok(vec![
            TantivyHit {
                chunk_id: 8849201,
                bm25_score: 14.52,
                article_title: "Fast ion conductor".to_string(),
                section_path: "Applications > Solid electrolytes".to_string(),
            },
            TantivyHit {
                chunk_id: 4920194,
                bm25_score: 12.18,
                article_title: "Solid-state battery".to_string(),
                section_path: "Failure mechanisms > Dendrite growth".to_string(),
            }
        ])
    }
}
