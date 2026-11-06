---
id: stratified-corpus-storage
title: "Stratified Corpus Ingestion & Storage Architecture (Blueprint B)"
aliases: ["Corpus Ingestion", "Stratum Storage", "Blueprint B"]
tags: [storage, wikipedia, lancedb, tantivy, embeddings]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[lancedb-and-arrow-schema]]"
  - "[[tantivy-bm25-lexical-index]]"
  - "[[cross-platform-matrix]]"
affected_components:
  - "src-tauri/src/storage/"
  - "tools/ingest/"
summary: >-
  Specification for Blueprint B two-tier corpus partitioning: Stratum A
  (deep-indexed 550k articles) and Stratum B (breadth-indexed 6.25M leads),
  achieving ~9.45M chunks under 12.0 GB disk footprint.
---

# Stratified Corpus Storage (Blueprint B)

To satisfy the deep historical and technical inquiry requirement while respecting a ~14.5 GB disk limit, English Wikipedia (~6.8 million total articles) is partitioned into two strata.

## Stratum Breakdown

1. **Stratum A (Deep-Index, ~550,000 Articles):**
   - **Scope:** All Wikipedia Vital Articles (Levels 1–5, ~50,000 foundational topics across sciences, history, technology, and philosophy) plus the top 500,000 most-viewed articles across trailing 24-month pageview logs.
   - **Granularity:** Full article text split into sliding chunks of $350\text{ tokens}$ with a $50\text{ token}$ overlap.
   - **Yield:** Approximately $3,200,000\text{ chunks}$.

2. **Stratum B (Breadth-Index, ~6,250,000 Articles):**
   - **Scope:** The entire remaining long-tail of English Wikipedia.
   - **Granularity:** Only the human-curated lead section (introductory 1 to 3 paragraphs prior to the first section header) is indexed as a single self-contained chunk per article.
   - **Yield:** Approximately $6,250,000\text{ chunks}$.

3. **Total Corpus Population:** $\approx 9,450,000\text{ chunks}$.

---

## Ingestion Pipeline Flow

```
Raw Wikipedia Multi-Stream XML (~22 GB BZ2 / ~105 GB Raw)
                         │
                         ▼
        wikiextractor / mwxml Parser (Rust/Python Worker)
                         │
         ┌───────────────┴───────────────┐
         ▼                               ▼
  Stratum A: Top 550k             Stratum B: Remaining 6.25M
  (Full Article Text)             (Lead Section Only)
         │                               │
  Sliding Window (350 tokens)     1 Single Lead Chunk
  (Yields ~3.2M chunks)           (Yields ~6.25M chunks)
         │                               │
         └───────────────┬───────────────┘
                         ▼
             Total Chunks: ~9,450,000
                         │
         ┌───────────────┴───────────────┐
         ▼                               ▼
  Nomic-Embed-Text-v1.5           Tantivy BM25 Engine
  256-dim Matryoshka MRL          Field Indexing:
  Scalar Quantization (SQ8)       • article_title (Boost: 3.0)
         │                        • section_title (Boost: 1.5)
         ▼                        • chunk_text (Boost: 1.0)
   corpus.lance                           │
   (~7.5 GB Disk)                         ▼
                                    tantivy_index/
                                    (~4.5 GB Disk)
```

---

## Storage Budget Verification Table

| Component | Target Size | Sizing Formula / Compression Technique |
| :--- | :--- | :--- |
| **Vector Storage** | **~2.42 GB** | $9.45 \times 10^6\text{ vectors} \times 256\text{ bytes (SQ8 quantized)}$. |
| **Index Overhead (IVF-PQ)** | **~1.10 GB** | Inverted File partitions with centroid lookup tables. |
| **Text Data (Lance Columnar)** | **~3.95 GB** | Zstandard (zstd) compressed string columns inside Lance (~3:1 ratio on raw text). |
| **Lexical Index (Tantivy)** | **~4.50 GB** | Compressed posting lists, term dictionary, and doc stores. |
| **Total Corpus Package** | **~11.97 GB** | Leaves $\approx 2.5\text{ GB}$ breathing room within the 14.5 GB envelope. |

---

## Distribution Architecture

Non-technical users cannot run local embedding pipelines for 9.5 million passages on a laptop (which would take 15–30 hours of continuous GPU execution). 

Therefore:
- Pre-indexed database files (`corpus.lance` and `tantivy_index`) must be distributed as pre-compiled, verified download archives.
- Split into verifiable ~2 GB chunks via HTTP range requests or peer-to-peer torrents.
- Managed transparently by the desktop client's setup wizard during first-run initialization.
- See [[cross-platform-matrix]].
