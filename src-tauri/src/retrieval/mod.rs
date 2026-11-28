pub mod rrf;
pub mod rerank;

use std::collections::HashMap;
use crate::GroundedChunkResult;
use crate::storage::lance::LanceStorage;
use crate::storage::tantivy::{TantivyHit, TantivySearcher};
use rerank::FlashRankReranker;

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

    // 2. Dense vector search via LanceDB (Top 30 candidates)
    // Generates 256-dim Matryoshka query vector
    let query_vector = rerank::generate_query_embedding(query);
    let dense_hits = if lance_path.exists() {
        let storage = LanceStorage::new(lance_path.clone());
        storage.search_knn(&query_vector, 30).await.unwrap_or_default()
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

    // 4. FlashRank Cross-Encoder reranking down to top_k (typically Top 5)
    let reranker = FlashRankReranker::default_cpu();
    let reranked = reranker.rerank(query, candidates, top_k);

    Ok(reranked.into_iter().take(top_k.max(1)).collect())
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
}
