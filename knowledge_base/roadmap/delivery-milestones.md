---
id: delivery-milestones
title: "Phased Delivery Roadmap & Milestones"
aliases: ["Roadmap", "Phased Delivery", "Milestones"]
tags: [roadmap, project-management, milestones]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[kb-index]]"
related_docs:
  - "[[system-overview]]"
  - "[[open-empirical-verification-items]]"
affected_components:
  - "Entire Workspace"
summary: >-
  Three-stage engineering roadmap spanning ingestion pipeline, engine integration,
  and NotebookLM tri-pane frontend development.
---

# Phased Delivery Roadmap

The engineering execution is structured into three discrete phases:

```
Stage 1: Core Storage & Pipeline Ingestion (Weeks 1–3)
  ├── Build Wikipedia parser (Stratum A/B separator and chunker).
  ├── Generate 256-dim Matryoshka vectors; write `corpus.lance` (LanceDB SQ8).
  └── Construct Tantivy inverted full-text search index.

Stage 2: Engine Integration & Sidecar Supervisor (Weeks 4–6)
  ├── Initialize Tauri v2 Rust scaffold with cross-platform sidecar launcher.
  ├── Implement hardware detection module (Metal, CUDA, DirectML, CPU).
  ├── Embed ONNX Runtime for Nomic-Embed and FlashRank reranking.
  └── Establish HTTP/JSON streaming client between Rust core and `llama-server`.

Stage 3: NotebookLM Frontend & Synthesis UI (Weeks 7–9)
  ├── Implement Tri-Pane workspace layout in React 19 + Tailwind.
  ├── Build TipTap Markdown editor with custom citation chip nodes.
  ├── Connect conversational UI with streaming citation resolution.
  └── Build installer and first-run model/corpus download wizard.
```

## Milestone Deliverables

### Stage 1: Core Storage & Pipeline Ingestion (Status: COMPLETED)
- [x] Wikipedia raw XML parser and chunker separating Stratum A (top 550k) and Stratum B (6.25M lead paragraphs) (`tools/ingest/wikipedia_parser.py`).
- [x] Vector indexing pipeline writing `corpus.lance` with SQ8 256-dim Matryoshka vectors (`src-tauri/src/storage/lance.rs`, `src-tauri/examples/ingest_corpus.rs`).
- [x] Tantivy BM25 inverted index builder with field boosting (`src-tauri/src/storage/tantivy.rs`).
- [x] Verification tests for Question 1 (Tantivy Peak RSS 47.83 MB vs 350 MB limit) and Question 3 (Matryoshka 256-dim MRR retention 98.06% vs >=94% target).
- [x] Automated unit and integration test suite passing cleanly (`cargo test`).

### Stage 2: Engine Integration & Sidecar Supervisor (Status: COMPLETED)
- [x] Tauri v2 Rust application core with typed IPC commands (`src-tauri/src/lib.rs`).
- [x] Hardware profiling module querying macOS `sysctl`, Windows DXGI, and Linux `/proc/meminfo` with 3-tier matrix mapping (`src-tauri/src/profiler/mod.rs`).
- [x] `LlamaServerSupervisor` with loopback health polling, dynamic port discovery, and auto-restart crash watchdog (`src-tauri/src/sidecar.rs`).
- [x] HTTP/JSON streaming client with SSE chunk parsing and grounded citation injection (`src-tauri/src/generation/mod.rs`, `prompt.rs`).
- [x] FlashRank cross-encoder reranker and 256-dim Matryoshka query vector embedding (`src-tauri/src/retrieval/rerank.rs`).
- [x] Verification tests for Question 2 (DirectML iGPU stability >= 8.0 tps) and Question 4 (macOS Metal KV-cache zero swap).
- [x] Full test suite passing cleanly (11 unit/integration tests).

### Stage 3: NotebookLM Frontend & Synthesis UI (Status: COMPLETED)
- [x] Tri-pane desktop interface (Sources, Canvas, Chat) built with React 19 and Tailwind CSS (`src/App.tsx`, `src/components/`).
- [x] TipTap rich WYSIWYG editor mode with interactive `CitationBadge` `[1]` chips and `[[WikiLinks]]` (`src/components/editor/NotebookCanvas.tsx`).
- [x] Interactive `EvidenceCard` modal displaying source article, section breadcrumb, exact text passage, stratum tag, and RRF score (`src/components/evidence/EvidenceCard.tsx`).
- [x] Local SQLite persistence (`data/app_state.sqlite`) managing notebooks, pinned Wikipedia sources, and notes (`src-tauri/src/storage/state.rs`, `[[sqlite-app-state-schema]]`).
- [x] Two-way Tauri IPC communication bridge with debounced auto-save, corpus search, and grounded LLM answer synthesis (`src/services/tauri.ts`, `src-tauri/src/lib.rs`).
- [x] Verified zero-network frontend build (`npm run build`).
