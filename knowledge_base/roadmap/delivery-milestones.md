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

### Stage 1: Core Storage & Pipeline Ingestion
- Wikipedia raw XML parser and chunker separating Stratum A (top 550k) and Stratum B (6.25M lead paragraphs).
- Vector indexing pipeline writing `corpus.lance` with SQ8 256-dim Matryoshka vectors.
- Tantivy BM25 inverted index builder with field boosting.
- Verification tests for Question 1 and Question 3.

### Stage 2: Engine Integration & Sidecar Supervisor
- Tauri v2 Rust application core.
- Hardware profiling module querying macOS `sysctl`, Windows DXGI, and Linux `/proc/meminfo`.
- `LlamaServerSupervisor` with loopback health polling and auto-restart watchdog.
- ONNX Runtime integration for query embedding and FlashRank cross-encoder reranking.
- Verification tests for Question 2 and Question 4.

### Stage 3: NotebookLM Frontend & Synthesis UI
- Tri-pane desktop interface (Sources, Canvas, Chat).
- TipTap block editor with `CitationBadge` `[1]` chips and `WikiLink` autocompletion.
- Interactive Evidence Card popup.
- Local SQLite database (`app_state.sqlite`) for notes, notebooks, and citations.
- First-run model and corpus download wizard.
