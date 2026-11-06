---
id: system-overview
title: "High-Level System Architecture"
aliases: ["Architecture", "System Architecture", "System Design"]
tags: [architecture, tauri, rust, react, sidecar]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[kb-index]]"
related_docs:
  - "[[stratified-corpus-storage]]"
  - "[[dual-path-hybrid-search]]"
  - "[[llama-server-supervisor]]"
  - "[[hardware-profiling-and-memory-matrix]]"
  - "[[tri-pane-notebooklm-ui]]"
affected_components:
  - "src-tauri/"
  - "src/"
summary: >-
  Architectural overview of the Local Wikipedia Research Studio, specifying the
  decoupled Tauri v2 desktop shell, native Rust storage/retrieval engine, and
  isolated llama.cpp inference sidecar.
---

# High-Level System Architecture

The **Local Wikipedia Research Studio** is a zero-network, privacy-first desktop application engineered for local knowledge synthesis, evidence-grounded question answering, and exploratory note-taking. It runs entirely on local consumer hardware without sending telemetry, queries, or documents to remote servers.

## Core Design Principles

1. **Zero Network / Absolute Privacy:** No remote API calls, no analytics, no external vector databases, and no cloud LLMs. All data stores, inference engines, and models live locally on the user's filesystem.
2. **Decoupled Three-Tier Topology:**
   - **Frontend UI Layer (React 19 + TipTap + Tailwind):** Fluid, non-blocking desktop client communicating with native backend solely via typed Tauri IPC commands.
   - **Native Rust Core (`src-tauri`):** Embedded system engine managing hardware profiling, vector search (LanceDB), lexical search (Tantivy), reranking (ONNX Runtime), and SQLite application state.
   - **Inference Sidecar (`llama-server`):** Supervised child process executing pre-quantized GGUF models via `llama.cpp` with zero-copy Metal/DirectML/Vulkan acceleration.
3. **Hard Resource Boundaries:**
   - System storage limit: $\le 16.0\text{ GB}$ total disk footprint for baseline corpus index.
   - System runtime limit: $\le 11.0\text{ GB}$ peak runtime RAM/VRAM usage under standard workloads.
   - Target baseline: Apple Silicon Mac (M5 baseline, 16 GB Unified Memory).

## Architectural Diagram

```
┌────────────────────────────────────────────────────────────────────────────────────────┐
│                               DESKTOP RUNTIME (Tauri v2)                               │
│  ┌──────────────────────────────────────────────────────────────────────────────────┐  │
│  │                    Frontend (React 19 + TipTap Editor + Tailwind)                │  │
│  │  [Panel 1: Sources & Pins]   [Panel 2: Note Canvas]   [Panel 3: Chat & Inspector]│  │
│  └────────────────────────────────────────┬─────────────────────────────────────────┘  │
│                                           │ Typed Tauri IPC Commands                   │
├───────────────────────────────────────────┼────────────────────────────────────────────┤
│ NATIVE RUST CORE                          ▼                                            │
│  ┌─────────────────────┐    ┌───────────────────────────┐    ┌──────────────────────┐  │
│  │ System Profiler     │    │ Storage & Retrieval Core  │    │ Sidecar Supervisor   │  │
│  │ • OS Memory Probe   │    │ • LanceDB (Embedded Rust) │    │ • Process Watchdog   │  │
│  │ • VRAM / Accelerator│    │ • Tantivy FTS (BM25)      │    │ • llama-server       │  │
│  │ • Profile Selector  │    │ • ONNX Rerank (FlashRank) │    │ • Health Check / IPC │  │
│  └─────────────────────┘    └─────────────┬─────────────┘    └──────────▲───────────┘  │
│                                           │ Top-k Grounded Chunks       │ JSON-RPC     │
│                                           └─────────────────────────────┘ Stream       │
├────────────────────────────────────────────────────────────────────────────────────────┤
│ EMBEDDED DATA STORES (Local Storage)                                                   │
│  ├── `corpus.lance`       -> 256-dim SQ8 Vectors + Compressed Text Chunks (~7.5 GB)    │
│  ├── `tantivy_index/`     -> Inverted BM25 Index for Hybrid Lexical Search (~4.5 GB)   │
│  ├── `app_state.sqlite`   -> User Notebooks, Notes, Documents, and Citations (~50 MB)  │
│  └── `models/`            -> GGUF Generator (~4.5 GB) + ONNX Embed/Rerank (~180 MB)    │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

## Component Boundaries

* **Frontend:** See [[tri-pane-notebooklm-ui]] and [[tiptap-editor-and-citation-chips]].
* **Storage & Indexing:** See [[stratified-corpus-storage]], [[lancedb-and-arrow-schema]], and [[tantivy-bm25-lexical-index]].
* **Search & Rerank:** See [[dual-path-hybrid-search]], [[reciprocal-rank-fusion]], and [[reranking-and-context-selection]].
* **Generation & Sidecar:** See [[grounded-prompt-specification]] and [[llama-server-supervisor]].
* **System Hardware & Memory Profiling:** See [[hardware-profiling-and-memory-matrix]] and [[apple-silicon-memory-budget]].
