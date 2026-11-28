---
id: dual-path-hybrid-search
title: "Dual-Path Hybrid Retrieval Pipeline"
aliases: ["Hybrid Search", "Retrieval Pipeline", "Search Flow"]
tags: [retrieval, hybrid-search, rrf, onnx, tantivy, lancedb]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[lancedb-and-arrow-schema]]"
  - "[[tantivy-bm25-lexical-index]]"
related_docs:
  - "[[reciprocal-rank-fusion]]"
  - "[[reranking-and-context-selection]]"
  - "[[grounded-prompt-specification]]"
affected_components:
  - "src-tauri/src/retrieval/mod.rs"
summary: >-
  Architectural specification for the dual-path hybrid search pipeline combining
  dense ONNX embeddings and lexical BM25 search into fused top candidates.
---

# Dual-Path Hybrid Retrieval Pipeline

The retrieval engine employs a dual-path design that simultaneously leverages semantic similarity and exact term matching to avoid vocabulary mismatch while retaining technical keyword precision.

## Pipeline Architecture Diagram

```
                              User Search / Prompt
                                       │
                    ┌──────────────────┴──────────────────┐
                    ▼                                     ▼
           Dense Vector Path                     Lexical Keyword Path
     Embed query via ONNX Runtime            Tokenize & parse BM25 terms
    (Nomic-Embed-Text-v1.5, 256-dim)         (Tantivy Rust Engine)
                    │                                     │
                    ▼                                     ▼
      LanceDB IVF-PQ ANN Search               Tantivy Inverted Index Search
         Top 30 Candidates                       Top 30 Candidates
                    │                                     │
                    └──────────────────┬──────────────────┘
                                       ▼
                         Reciprocal Rank Fusion (RRF)
                         Score = Σ [ 1 / (60 + Rank_i) ]
                                       │
                                       ▼
                           Top 40 Merged Candidates
                                       │
                                       ▼
                         FlashRank Cross-Encoder Reranker
                         (Pruned MiniLM-L-2-v2 ONNX, CPU)
                                       │
                                       ▼
                           Top 5 Grounded Passages
                                       │
                                       ▼
                         Prompt Construction & LLM Call
```

## Step-by-Step Execution Sequence

1. **Query Ingestion:** User inputs a search query or chat prompt via Tauri IPC.
2. **Parallel Fan-Out:**
   - **Dense Path:** Query is embedded via `nomic-embed-text-v1.5` running locally in ONNX Runtime, truncated to 256 dimensions. LanceDB executes IVF-PQ Approximate Nearest Neighbor (ANN) search to extract the **Top 30** dense candidates $\mathcal{D}_{\text{dense}}$.
   - **Lexical Path:** Tantivy tokenizes the query and evaluates BM25 scores against `article_title` (3.0x), `section_path` (1.5x), and `chunk_text` (1.0x) to extract the **Top 30** lexical candidates $\mathcal{D}_{\text{lexical}}$.
3. **Fusion:** Candidates are merged via Reciprocal Rank Fusion ($k_{\text{rrf}} = 60$) into the **Top 40** unified candidates (see [[reciprocal-rank-fusion]]).
4. **Cross-Encoder Reranking:** FlashRank evaluates the 40 merged candidates against the user prompt to produce the definitive **Top 5** context passages (see [[reranking-and-context-selection]]).
5. **Prompt Injection:** The top 5 passages are formatted with citation indices `[1]` to `[5]` and passed to the LLM (see [[grounded-prompt-specification]]).

## Pinned sources: boost vs. scope (2026-11-27)

`execute_hybrid_search(query, top_k, pinned_articles, restrict_to_pinned)`:

- **Boost** (`restrict_to_pinned = false`, sidebar scope *All*): passages from pinned articles get `+0.05` added to their RRF score before reranking.
- **Scope** (`restrict_to_pinned = true`, sidebar scope *Pinned only*): candidates outside the pinned titles are dropped, and every passage of each pinned article (up to 60 per article, via `get_article_chunks_by_title`) is added to the pool, because those passages may not have made the global top 30. The reranker then picks `top_k`. This is the NotebookLM behavior: answers come only from the sources you chose.

The chat requests `top_k = 6`. Short or pronoun-heavy follow-up questions are prefixed with the previous user question before retrieval (`retrievalQuery` in `App.tsx`).
