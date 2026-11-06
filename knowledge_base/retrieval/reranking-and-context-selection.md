---
id: reranking-and-context-selection
title: "Cross-Encoder Reranking & Context Selection (FlashRank)"
aliases: ["Reranker", "FlashRank", "Context Selection"]
tags: [retrieval, reranker, flashrank, onnx, mini-lm]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[reciprocal-rank-fusion]]"
related_docs:
  - "[[grounded-prompt-specification]]"
  - "[[hardware-profiling-and-memory-matrix]]"
affected_components:
  - "src-tauri/src/retrieval/rerank.rs"
summary: >-
  Specification for the FlashRank cross-encoder reranking step using pruned
  MiniLM-L-2-v2 ONNX on CPU to narrow 40 RRF candidates down to top 5 passages.
---

# Cross-Encoder Reranking & Context Selection

While bi-encoder embeddings and BM25 retrieve high-recall candidate sets quickly, full cross-attention between query and candidate passage is required to accurately filter out superficial term matches and capture fine-grained semantic relevance.

## Engine & Model Specification

- **Engine:** FlashRank running inside ONNX Runtime (CPU execution provider).
- **Model:** Pruned `MiniLM-L-2-v2` cross-encoder.
- **Model Disk Size:** $\approx 45\text{ MB}$.
- **Runtime RAM Consumption:** $\approx 45\text{ MB}$.
- **Input:** Top 40 candidates from RRF fusion alongside the user's raw query string.
- **Batching & Latency:** Processes 40 pairs in $< 45\text{ ms}$ on standard Apple Silicon M-series or modern x86_64 CPUs.

## Output Filtering

1. Cross-encoder scores are computed for each pair:
   $$s(q, d_i) = \text{CrossEncoder}(q, d_i)$$
2. Candidates are sorted descending by score $s(q, d_i)$.
3. The **Top 5** passages are selected as the definitive context set for grounded synthesis.
4. Passages with negative or anomalous scores below threshold are pruned to prevent context dilution if fewer than 5 valid candidates exist.
5. Selected passages are passed directly to [[grounded-prompt-specification]].
