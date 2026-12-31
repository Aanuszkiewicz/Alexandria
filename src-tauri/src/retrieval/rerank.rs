use crate::GroundedChunkResult;
use super::encoders;

pub const DEFAULT_TOP_CONTEXT: usize = 5;
/// Only the best-fused candidates go through the cross-encoder: on CPU it costs ~10 ms per
/// passage (M5), so 16 keeps reranking under a fifth of a second. Own sources are read on top of these. The rest keep their fused order.
pub const RERANK_CANDIDATES: usize = 16;

/// Cross-encoder reranking of fused candidates per [[reranking-and-context-selection]].
///
/// With the reranker installed, the first `limit` get the cross-encoder's relevance
/// probability (0–1) as their `rrf_score` and are reordered by it; any further candidates follow
/// in fused order with score 0. Without the reranker, the fused order is kept unchanged.
/// `boosted` passages (pinned sources) get +0.05.
///
/// Blocking: run on a blocking thread.
pub fn rerank(
    query: &str,
    candidates: Vec<GroundedChunkResult>,
    top_k: usize,
    limit: usize,
    boosted: impl Fn(&GroundedChunkResult) -> bool,
) -> Vec<GroundedChunkResult> {
    let top_k = top_k.max(1);
    if candidates.is_empty() {
        return Vec::new();
    }

    if !encoders::is_installed(&encoders::RERANKER) {
        return candidates.into_iter().take(top_k).collect();
    }

    let mut candidates = candidates;
    let tail = candidates.split_off(candidates.len().min(limit));
    let passages: Vec<String> = candidates
        .iter()
        .map(|c| encoders::passage_text(&c.article_title, &c.section_path, &c.text))
        .collect();
    let scores = match encoders::rerank_scores(query, &passages) {
        Ok(s) => s,
        Err(e) => {
            log::warn!("[Retrieval] reranker unavailable, keeping fused order: {}", e);
            candidates.extend(tail);
            return candidates.into_iter().take(top_k).collect();
        }
    };

    let mut scored: Vec<(GroundedChunkResult, f32)> = candidates
        .into_iter()
        .zip(scores)
        .map(|(c, s)| {
            let s = if boosted(&c) { s + 0.05 } else { s };
            (c, s)
        })
        .collect();
    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    scored
        .into_iter()
        .map(|(mut c, s)| {
            c.rrf_score = s;
            c
        })
        .chain(tail.into_iter().map(|mut c| {
            c.rrf_score = 0.0;
            c
        }))
        .take(top_k)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(id: u64, title: &str, text: &str, score: f32) -> GroundedChunkResult {
        GroundedChunkResult {
            chunk_id: id,
            article_id: id as u32,
            article_title: title.into(),
            section_path: "Overview".into(),
            stratum: 0,
            text: text.into(),
            rrf_score: score,
            source_id: None,
        }
    }

    #[test]
    fn empty_input_and_top_k_are_respected() {
        assert!(rerank("q", Vec::new(), 5, RERANK_CANDIDATES, |_| false).is_empty());
        let many: Vec<_> = (0..10).map(|i| chunk(i, "T", "text", 0.1)).collect();
        assert_eq!(rerank("q", many, 3, RERANK_CANDIDATES, |_| false).len(), 3);
    }

    /// Needs the encoders installed.
    #[test]
    #[ignore]
    fn cross_encoder_puts_relevant_passage_first() {
        let candidates = vec![
            chunk(1, "Gardening", "Unrelated text about soil management and compost.", 0.03),
            chunk(2, "Solid-state battery", "Dendrite penetration across ceramic separators causes electrical shorts during high-rate charging.", 0.01),
        ];
        let out = rerank("Why do solid-state batteries short circuit?", candidates, 5, RERANK_CANDIDATES, |_| false);
        assert_eq!(out[0].chunk_id, 2);
        assert!(out[0].rrf_score > out[1].rrf_score);
    }
}
