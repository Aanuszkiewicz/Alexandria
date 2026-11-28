pub mod encoders;
pub mod rrf;
pub mod rerank;

use std::collections::HashMap;
use crate::GroundedChunkResult;
use crate::storage::lance::LanceStorage;
use crate::storage::tantivy::{TantivyHit, TantivySearcher};

/// Hybrid BM25 + vector search, fused with RRF and reranked.
///
/// `restrict_to_pinned`: only return passages from `pinned_articles` (NotebookLM-style source scope).
/// Otherwise pinned articles just get a ranking boost.
pub async fn execute_hybrid_search(
    query: &str,
    top_k: usize,
    pinned_articles: &[String],
    restrict_to_pinned: bool,
) -> Result<Vec<GroundedChunkResult>, String> {
    let restrict = restrict_to_pinned && !pinned_articles.is_empty();
    let data_dir = crate::storage::resolve_data_dir();
    let tantivy_path = data_dir.join("tantivy_index");
    let lance_path = data_dir.join("corpus.lance");

    // 1. Lexical BM25 search via Tantivy (Top 30 candidates)
    let lexical_hits = if tantivy_path.exists() {
        if let Ok(searcher) = TantivySearcher::open_or_create(&tantivy_path) {
            searcher.search_bm25(query, 30).unwrap_or_default()
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };

    let lexical_ranks: Vec<(u64, usize)> = lexical_hits
        .iter()
        .enumerate()
        .map(|(idx, hit)| (hit.chunk_id, idx + 1))
        .collect();

    // Map chunk_id to TantivyHit for rapid content retrieval
    let mut hit_map: HashMap<u64, TantivyHit> = lexical_hits
        .into_iter()
        .map(|hit| (hit.chunk_id, hit))
        .collect();

    // 2. Dense vector search via LanceDB (Top 30 candidates), only when the corpus vectors were
    // produced by the embedder we have installed. Otherwise search is lexical-only.
    let dense_hits = if lance_path.exists()
        && encoders::is_installed(&encoders::EMBEDDER)
        && encoders::corpus_vectors_match(&data_dir)
    {
        let q = query.to_string();
        match tokio::task::spawn_blocking(move || encoders::embed_query(&q)).await {
            Ok(Ok(query_vector)) => {
                let storage = LanceStorage::new(lance_path.clone());
                storage.search_knn(&query_vector, 30).await.unwrap_or_default()
            }
            Ok(Err(e)) => {
                log::warn!("[Retrieval] query embedding failed, lexical-only: {}", e);
                Vec::new()
            }
            Err(e) => {
                log::warn!("[Retrieval] embedding task failed, lexical-only: {}", e);
                Vec::new()
            }
        }
    } else {
        Vec::new()
    };

    let dense_ranks: Vec<(u64, usize)> = dense_hits
        .iter()
        .enumerate()
        .map(|(idx, &(chunk_id, _))| (chunk_id, idx + 1))
        .collect();

    // 3. Reciprocal Rank Fusion (k_rrf = 60)
    let mut fused = rrf::calculate_rrf(&dense_ranks, &lexical_ranks);

    // Hydrate any chunks present in LanceDB that were not in Tantivy top hits
    let missing_chunk_ids: Vec<u64> = fused
        .iter()
        .filter(|c| !hit_map.contains_key(&c.chunk_id))
        .map(|c| c.chunk_id)
        .collect();

    if !missing_chunk_ids.is_empty() && lance_path.exists() {
        let storage = LanceStorage::new(lance_path.clone());
        if let Ok(lance_chunks) = storage.get_chunks_by_ids(&missing_chunk_ids).await {
            for c in lance_chunks {
                hit_map.insert(
                    c.chunk_id,
                    TantivyHit {
                        chunk_id: c.chunk_id,
                        bm25_score: 0.0,
                        article_id: c.article_id,
                        article_title: c.article_title,
                        section_path: c.section_path,
                        stratum: c.stratum,
                        text: c.text,
                    },
                );
            }
        }
    }

    // Apply pinned article bias boost if matched
    if !pinned_articles.is_empty() {
        for candidate in &mut fused {
            if let Some(hit) = hit_map.get(&candidate.chunk_id) {
                if pinned_articles.iter().any(|p| p.eq_ignore_ascii_case(&hit.article_title)) {
                    // Pinned boost (+0.05) per [[dual-path-hybrid-search]]
                    candidate.rrf_score += 0.05;
                }
            }
        }
        fused.sort_by(|a, b| b.rrf_score.partial_cmp(&a.rrf_score).unwrap_or(std::cmp::Ordering::Equal));
    }

    let is_pinned = |title: &str| pinned_articles.iter().any(|p| p.eq_ignore_ascii_case(title));

    // Convert top RRF candidates to GroundedChunkResults (up to Top 40)
    let in_scope: std::collections::HashSet<u64> = hit_map
        .values()
        .filter(|h| !restrict || is_pinned(&h.article_title))
        .map(|h| h.chunk_id)
        .collect();
    let mut candidates: Vec<GroundedChunkResult> = fused
        .into_iter()
        .filter(|c| in_scope.contains(&c.chunk_id))
        .take(40)
        .filter_map(|candidate| {
            hit_map.remove(&candidate.chunk_id).map(|hit| GroundedChunkResult {
                chunk_id: hit.chunk_id,
                article_id: hit.article_id,
                article_title: hit.article_title,
                section_path: hit.section_path,
                stratum: hit.stratum,
                text: hit.text,
                rrf_score: candidate.rrf_score,
            })
        })
        .collect();

    // Scoped search: the pinned articles' own passages may not have made the global top-30,
    // so add them directly and let the reranker choose.
    if restrict && tantivy_path.exists() {
        if let Ok(searcher) = TantivySearcher::open_or_create(&tantivy_path) {
            for title in pinned_articles {
                for hit in searcher.get_article_chunks_by_title(title).unwrap_or_default().into_iter().take(60) {
                    if !candidates.iter().any(|c| c.chunk_id == hit.chunk_id) {
                        candidates.push(GroundedChunkResult {
                            chunk_id: hit.chunk_id,
                            article_id: hit.article_id,
                            article_title: hit.article_title,
                            section_path: hit.section_path,
                            stratum: hit.stratum,
                            text: hit.text,
                            rrf_score: 0.0,
                        });
                    }
                }
            }
        }
    }

    // 4. Cross-encoder reranking down to top_k (typically Top 5)
    let q = query.to_string();
    let pinned: Vec<String> = pinned_articles.to_vec();
    tokio::task::spawn_blocking(move || {
        rerank::rerank(&q, candidates, top_k, |c| {
            pinned.iter().any(|p| p.eq_ignore_ascii_case(&c.article_title))
        })
    })
    .await
    .map_err(|e| format!("Reranking task failed: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_hybrid_search_execution() {
        let results = execute_hybrid_search("battery", 3, &[], false).await;
        assert!(results.is_ok());
        let hits = results.unwrap();
        assert!(!hits.is_empty());
        assert!(hits.iter().any(|h| h.article_title.to_lowercase().contains("battery") || h.text.to_lowercase().contains("battery")));
    }

    /// Needs the encoders installed and the Vital Articles library built into `data/`
    /// (README → "First library").
    #[tokio::test]
    #[ignore]
    async fn semantic_search_ranks_paraphrased_questions() {
        let data_dir = crate::storage::resolve_data_dir();
        assert!(encoders::corpus_vectors_match(&data_dir), "library not built with the embedder");
        // Each question avoids the article's title words.
        // (question, topic). Relevance is per passage: the best answer can sit in a neighbouring
        // article ("Natural disaster > Tsunami", or "Light" saying "Sunlight provides the energy
        // that green plants use to create sugars"), so the top passage's title or section must
        // name the topic, and its text must mention it.
        let cases = [
            ("how do green plants turn sunlight into sugar", "photosynth"),
            ("the mould-derived drug that first cured bacterial infections", "penicillin"),
            ("giant sea waves caused by undersea earthquakes", "tsunami"),
            ("region of spacetime where gravity is so strong nothing escapes", "black hole"),
            ("Gutenberg's movable type invention that spread books across Europe", "print"),
            ("what caused the fall of the Western Roman Empire", "roman"),
        ];
        for (q, topic) in cases {
            let t = std::time::Instant::now();
            let hits = execute_hybrid_search(q, 3, &[], false).await.unwrap();
            let top = &hits[0];
            println!("{:?}  {:<70} -> {} :: {}", t.elapsed(), q, top.article_title, top.section_path);
            let located = format!("{} {}", top.article_title, top.section_path).to_lowercase();
            let text = top.text.to_lowercase();
            assert!(located.contains(topic) || text.contains(topic), "query: {} -> {:?}", q, top.article_title);
        }
    }
}
