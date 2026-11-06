---
id: apple-silicon-memory-budget
title: "Baseline Memory Allocation Plan (Apple Silicon 16GB Baseline)"
aliases: ["Memory Budget", "M5 16GB Baseline", "Memory Plan"]
tags: [hardware, memory, apple-silicon, metal, budgets]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[hardware-profiling-and-memory-matrix]]"
related_docs:
  - "[[open-empirical-verification-items]]"
  - "[[llama-server-supervisor]]"
affected_components:
  - "src-tauri/src/profiler/"
summary: >-
  Exact resident memory breakdown for the 16 GB Apple Silicon baseline target,
  demonstrating compliance with the <= 11.0 GB peak runtime limit.
---

# Baseline Memory Allocation Plan (16 GB Unified Memory)

The primary baseline target is an Apple Silicon Mac (e.g. M5 baseline) configured with 16 GB Unified Memory. 
The system enforces a hard peak runtime ceiling of $\le 11.0\text{ GB}$ across all application components, preserving a massive $> 5.0\text{ GB}$ buffer for macOS and system services.

## Memory Partitioning Breakdown

```
Total Hardware RAM: 16,384 MB (16.0 GB)
├─ macOS Operating System & Display Compositor:       ~4,200 MB
├─ Qwen2.5-7B-Instruct Weights (Q4_K_M):             ~4,680 MB
├─ llama.cpp KV Cache (8,192 tokens, FP16/Q8_0):     ~1,024 MB
├─ Embedding Model (Nomic-Embed via ONNX CPU/Metal):   ~180 MB
├─ Cross-Encoder Reranker (FlashRank ONNX CPU):         ~45 MB
├─ LanceDB Memory-Mapped Working Set:                  ~450 MB
├─ Tantivy Inverted Index Cache:                       ~300 MB
├─ Tauri App Shell + WebKit WebView:                   ~120 MB
└─ Unallocated Safety Buffer (Prevents swap thrash): ~5,385 MB
```

## Budget Verification Table

| Subsystem Component | Allocated Size | Memory Management Mechanism |
| :--- | :--- | :--- |
| **Qwen2.5-7B-Instruct Weights** | ~4,680 MB | `llama.cpp` zero-copy Metal buffer allocation (`Q4_K_M`). |
| **KV Cache ($C = 8,192\text{ tokens}$)** | ~1,024 MB | Pre-allocated unified memory KV buffer (`Q8_0` / `FP16`). |
| **Nomic-Embed-Text-v1.5** | ~180 MB | ONNX Runtime static tensor allocation. |
| **FlashRank Reranker** | ~45 MB | ONNX Runtime CPU inference buffer. |
| **LanceDB Working Set** | ~450 MB | OS Virtual Memory `mmap` cache (auto-paged). |
| **Tantivy Index Cache** | ~300 MB | Fast-field directory cache and block decoders. |
| **Tauri App Shell + WebKit** | ~120 MB | Native WebView process resident memory. |
| **Total Active Application Footprint** | **~6,799 MB** | Well within the $\le 11.0\text{ GB}$ ceiling limit. |

## Thrash Prevention

With $\sim 5,385\text{ MB}$ unallocated safety buffer and macOS taking $\sim 4,200\text{ MB}$, the system avoids triggering kernel compressed memory or disk swap.
See [[open-empirical-verification-items#Question 4: KV-Cache Memory Fragmentation]].
