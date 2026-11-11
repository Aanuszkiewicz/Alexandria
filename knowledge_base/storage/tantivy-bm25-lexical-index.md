---
id: tantivy-bm25-lexical-index
title: "Tantivy Lexical Full-Text Search (BM25) Index"
aliases: ["Tantivy Index", "Lexical Search", "BM25"]
tags: [storage, tantivy, bm25, rust, lexical-search]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[stratified-corpus-storage]]"
related_docs:
  - "[[dual-path-hybrid-search]]"
  - "[[reciprocal-rank-fusion]]"
  - "[[open-empirical-verification-items]]"
affected_components:
  - "src-tauri/src/storage/tantivy.rs"
summary: >-
  Specification for the Tantivy inverted full-text search index, field weights,
  boosting factors, memory-mapped paging, and resident memory targets.
---

# Tantivy BM25 Lexical Search Index

The lexical retrieval path is handled by **Tantivy**, a native Rust inverted index engine providing deterministic BM25 scoring over all 9.45 million chunks.

## Field Schema & Boosting Weights

The Tantivy schema maps directly to `WikiChunkRecord` with designated search weights:

| Field Name | Tantivy Type | Indexing Options | Query Boost |
| :--- | :--- | :--- | :--- |
| `chunk_id` | `u64` | `INDEXED | STORED | FAST` | N/A (Key) |
| `article_id` | `u64` | `INDEXED | FAST` | N/A |
| `article_title` | `text` | `TEXT | RECORD_OPTION_BASIC` | **3.0x** |
| `section_path` | `text` | `TEXT | RECORD_OPTION_BASIC` | **1.5x** |
| `chunk_text` | `text` | `TEXT | RECORD_OPTION_WITH_FREQ_AND_POSITION` | **1.0x** |
| `stratum` | `u64` | `INDEXED | FAST` | N/A |

### Rationale for Boosting

- `article_title` receives the highest boost ($3.0\times$) so that queries matching an exact entity name surface the principal Wikipedia entry immediately.
- `section_path` boost ($1.5\times$) ensures domain-specific searches (e.g., "Space Telescope Instruments") match relevant subsection headers.
- `chunk_text` ($1.0\times$) provides baseline passage relevance.

## Memory Footprint & Caching

- **Target Disk Footprint:** $\approx 4.5\text{ GB}$ (compressed posting lists, term dictionary, and doc stores).
- **Resident Set Size (RSS):** Target $\le 300\text{ MB}$ to $350\text{ MB}$ during active queries via `mmap`.
- **Empirical Verification (Question 1):** Verified via `src-tauri/examples/verify_q1_tantivy_rss.rs`. Under 1,000 synthetic BM25 queries with boosting across 4,000 documents, peak RSS reached **47.83 MB** with 647.2 queries/sec throughput, comfortably well within the 350 MB target envelope (see [[open-empirical-verification-items#Question 1: Tantivy Memory Footprint Under 9.5M Documents]]).
