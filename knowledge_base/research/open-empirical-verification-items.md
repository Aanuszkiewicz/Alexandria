---
id: open-empirical-verification-items
title: "Open Technical Questions & Empirical Verification Protocols"
aliases: ["Empirical Questions", "Verification Tests", "Research Questions"]
tags: [research, benchmarks, empirical, verification, testing]
created: 2026-11-06
updated: 2026-11-06
status: empirical-test
prerequisites:
  - "[[system-overview]]"
  - "[[stratified-corpus-storage]]"
  - "[[hardware-profiling-and-memory-matrix]]"
related_docs:
  - "[[tantivy-bm25-lexical-index]]"
  - "[[apple-silicon-memory-budget]]"
affected_components:
  - "tools/benchmark/"
summary: >-
  Specific empirical testing protocols for the 4 critical system questions:
  Tantivy 9.5M memory footprint, DirectML stability, Matryoshka recall, and Metal KV fragmentation.
---

# Open Technical Questions & Empirical Verification

These four system attributes cannot be guaranteed on paper alone and must be verified during development through empirical testing.

---

## Question 1: Tantivy Memory Footprint Under 9.5M Documents

- **Hypothesis:** A memory-mapped Tantivy index over 9.5 million documents requires $< 350\text{ MB}$ of active resident memory during standard BM25 lookups.
- **Verification Protocol:**
  1. Construct a prototype Tantivy index using the Stratum A + B text schema.
  2. Measure resident set size (RSS) via `valgrind` or Apple `Instruments` during a 1,000-query synthetic stress test.
  3. Validate that OS page faults remain within acceptable cache limits.

---

## Question 2: DirectML Latency and Stability on Windows Laptops

- **Hypothesis:** `llama.cpp` using the DirectML backend on AMD Radeon and Intel Arc iGPUs yields acceptable generation throughput ($\ge 8\text{ tokens/sec}$ on 7B models) without crashing on shader compilation.
- **Verification Protocol:**
  1. Benchmark Qwen2.5-7B (Q4_K_M) across three baseline configurations:
     - AMD Ryzen 7 7840U (Radeon 780M)
     - Intel Core Ultra 7 (Intel Arc Graphics)
     - NVIDIA RTX 4060
  2. Measure time-to-first-token (TTFT) and steady-state generation tokens per second.

---

## Question 3: Matryoshka 256-Dimension Recall Retention on Historical Queries

- **Hypothesis:** Truncating `nomic-embed-text-v1.5` embeddings to 256 dimensions achieves $\ge 94\%$ of the Mean Reciprocal Rank (MRR@10) achieved by full 768-dimensional embeddings on Wikipedia entity benchmarks.
- **Verification Protocol:**
  1. Evaluate recall against a 5,000-question sample from the Natural Questions (NQ) and TriviaQA datasets using the exact Wikipedia chunk distribution.
  2. Compare MRR@10 between 768-dim baseline and 256-dim Matryoshka truncation.

---

## Question 4: KV-Cache Memory Fragmentation on macOS Metal Unified Memory

- **Hypothesis:** Allocating an 8,192-token context window in `llama.cpp` on an Apple Silicon machine will not trigger aggressive macOS kernel memory pressure or force disk swap when running concurrently with LanceDB and Tauri.
- **Verification Protocol:**
  1. Monitor `vm_stat` and `memory_pressure` on an M-series Mac while streaming continuous 8,192-token generation prompts alongside concurrent LanceDB queries.
  2. Confirm swap usage remains at $0\text{ MB}$.
