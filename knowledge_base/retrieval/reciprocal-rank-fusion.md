---
id: reciprocal-rank-fusion
title: "Reciprocal Rank Fusion (RRF) Formulation & Constants"
aliases: ["RRF", "Rank Fusion", "Reciprocal Rank Fusion"]
tags: [retrieval, rrf, math, ranking]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[dual-path-hybrid-search]]"
related_docs:
  - "[[reranking-and-context-selection]]"
affected_components:
  - "src-tauri/src/retrieval/rrf.rs"
summary: >-
  Mathematical definition of Reciprocal Rank Fusion (RRF) with constant k_rrf = 60,
  merging 30 dense and 30 lexical candidates into the top 40 items.
---

# Reciprocal Rank Fusion (RRF)

Reciprocal Rank Fusion provides a scale-invariant mechanism to combine ranking results from heterogeneous retrieval systems (vector distance vs BM25 term scores) without requiring score normalization calibration.

## Mathematical Formulation

For each unique chunk $d$ in the union of dense candidates $\mathcal{D}_{\text{dense}}$ and lexical candidates $\mathcal{D}_{\text{lexical}}$:

$$RRF(d) = \sum_{m \in \{\text{dense}, \text{lexical}\}} \frac{I(d \in \mathcal{D}_m)}{k_{\text{rrf}} + \text{rank}_m(d)}$$

Where:
- $\mathcal{D}_{\text{dense}}$ contains the top 30 candidates from LanceDB.
- $\mathcal{D}_{\text{lexical}}$ contains the top 30 candidates from Tantivy.
- $\text{rank}_m(d) \in \{1, 2, \dots, 30\}$ denotes the 1-based rank position of passage $d$ in system $m$.
- $I(d \in \mathcal{D}_m)$ is the indicator function ($1$ if present, $0$ otherwise).
- $k_{\text{rrf}} = 60$ is the standard smoothing constant preventing top-ranked items from dominating disproportionately.

## Algorithmic Properties

1. **Equitable Weighting:** A candidate appearing at rank 1 in both paths receives:
   $$RRF(d) = \frac{1}{60 + 1} + \frac{1}{60 + 1} = \frac{2}{61} \approx 0.03278$$
2. **Single-Path High Confidence:** A candidate appearing at rank 1 in only one path receives:
   $$RRF(d) = \frac{1}{61} \approx 0.01639$$
3. **Candidate Pool Size:**
   - Input: $30 + 30 = 60$ potential slots (with duplicates removed, typically 40 to 55 unique passages).
   - Output: The top **40** documents by highest $RRF(d)$ score are passed downstream to FlashRank cross-encoder reranking (see [[reranking-and-context-selection]]).
