use std::collections::HashMap;

pub const K_RRF: f32 = 60.0;

#[derive(Debug, Clone)]
pub struct ScoredCandidate {
    pub chunk_id: u64,
    pub rrf_score: f32,
    pub rank_dense: Option<usize>,
    pub rank_lexical: Option<usize>,
}

pub fn calculate_rrf(
    dense_ranks: &[(u64, usize)],     // (chunk_id, 1-based rank)
    lexical_ranks: &[(u64, usize)],   // (chunk_id, 1-based rank)
) -> Vec<ScoredCandidate> {
    let mut scores: HashMap<u64, (f32, Option<usize>, Option<usize>)> = HashMap::new();

    for &(chunk_id, rank) in dense_ranks {
        let entry = scores.entry(chunk_id).or_insert((0.0, None, None));
        entry.0 += 1.0 / (K_RRF + rank as f32);
        entry.1 = Some(rank);
    }

    for &(chunk_id, rank) in lexical_ranks {
        let entry = scores.entry(chunk_id).or_insert((0.0, None, None));
        entry.0 += 1.0 / (K_RRF + rank as f32);
        entry.2 = Some(rank);
    }

    let mut merged: Vec<ScoredCandidate> = scores
        .into_iter()
        .map(|(chunk_id, (score, r_dense, r_lexical))| ScoredCandidate {
            chunk_id,
            rrf_score: score,
            rank_dense: r_dense,
            rank_lexical: r_lexical,
        })
        .collect();

    merged.sort_by(|a, b| b.rrf_score.partial_cmp(&a.rrf_score).unwrap_or(std::cmp::Ordering::Equal));
    merged
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rrf_scoring() {
        let dense = vec![(101, 1), (102, 2)];
        let lexical = vec![(101, 1), (103, 2)];
        let fused = calculate_rrf(&dense, &lexical);

        assert_eq!(fused[0].chunk_id, 101);
        let expected_101 = (1.0 / 61.0) + (1.0 / 61.0);
        assert!((fused[0].rrf_score - expected_101).abs() < 1e-6);
    }
}
