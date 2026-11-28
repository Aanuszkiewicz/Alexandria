---
id: kb-index
title: "Alexandria: Own Your Intelligence - Knowledge Base (MOC)"
aliases: ["MOC", "Index", "Knowledge Base Home", "Alexandria Docs"]
tags: [alexandria, knowledge-base, moc, architecture, system-design]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites: []
related_docs:
  - "[[system-overview]]"
  - "[[stratified-corpus-storage]]"
  - "[[dual-path-hybrid-search]]"
  - "[[hardware-profiling-and-memory-matrix]]"
  - "[[llama-server-supervisor]]"
  - "[[llm-streaming-and-ipc-protocol]]"
  - "[[tri-pane-notebooklm-ui]]"
  - "[[comprehensive-research-workflow-plan]]"
  - "[[cross-platform-matrix]]"
  - "[[open-empirical-verification-items]]"
  - "[[delivery-milestones]]"
  - "[[security-and-airgap-hardening]]"
  - "[[sqlite-app-state-schema]]"
  - "[[model-catalog]]"
  - "[[theming-and-tooltips]]"
affected_components:
  - "Entire Workspace"
summary: >-
  Master Map of Content (MOC) and central entrypoint for the Alexandria
  ("Own your intelligence") Knowledge Base. Documents system pillars, subsystem
  links, and document hierarchy.
---

# Alexandria: Knowledge Base MOC
> **Brand Directive:** Own your intelligence.

Welcome to the central Knowledge Base for **Alexandria** (zero-network, privacy-first local knowledge synthesis and research studio). 
This knowledge base acts as the permanent single source of truth for all system architecture, mathematical formulations, hardware allocations, data schemas, retrieval mechanics, and UI specifications.

> **Agent Directive:** Consult the documents linked below before creating or modifying any codebase modules. All design logic, algorithmic thresholds, and API contracts defined herein are authoritative. Never rewrite or re-research these specifications.

---

## Knowledge Map & Subsystem Architecture

### 1. High-Level Architecture & Core Principles
* [[system-overview]] — Architectural decoupling, Tauri v2 desktop runtime, Rust engine, and sidecar model.
* [[security-and-airgap-hardening]] — Zero-network airgap verification, proxy isolation, CSP, and threat model.
* [[open-empirical-verification-items]] — The 4 critical empirical test items (Tantivy RSS, DirectML throughput, Matryoshka recall, KV-cache fragmentation).
* [[delivery-milestones]] — Phased implementation roadmap (Stages 1 through 3).

### 2. Storage & Corpus Ingestion (Blueprint B)
* [[stratified-corpus-storage]] — Stratum A (550k deep articles) vs Stratum B (6.25M lead chunks), chunking specifications, and storage budgets.
* [[lancedb-and-arrow-schema]] — Apache Arrow / LanceDB columnar layout, SQ8 quantization, and IVF-PQ indexing.
* [[tantivy-bm25-lexical-index]] — Tantivy full-text inverted index, field boosting rules, and memory footprint.
* [[sqlite-app-state-schema]] — SQLite database schema (`app_state.sqlite`), notebook persistence, pinned sources, and user notes.

### 3. Retrieval, Fusion & Grounded Synthesis
* [[dual-path-hybrid-search]] — Dual-path execution pipeline: Dense ONNX embedding path and Lexical Tantivy path.
* [[reciprocal-rank-fusion]] — Reciprocal Rank Fusion (RRF) formula, $k_{\text{rrf}} = 60$ constant, and candidate merging.
* [[reranking-and-context-selection]] — FlashRank MiniLM-L-2-v2 cross-encoder reranking and top-5 grounded selection.
* [[grounded-prompt-specification]] — Grounding system prompt, citation marker enforcement `[1]`, and strict evidence verification rules.

### 4. Hardware Profiling & Resource Management
* [[hardware-profiling-and-memory-matrix]] — Hardware detection routines (`sysctl`, DXGI, `/proc/meminfo`), tier profiles (Lean, Standard, Max Reasoning).
* [[apple-silicon-memory-budget]] — Baseline memory allocation breakdown for M5 16GB Unified Memory hardware.
* [[model-catalog]] — The verified November 2026 GGUF catalog (Qwen3.5/3.8, Gemma 4, DeepSeek R1 0528, Granite 4.1, gpt-oss), RAM-based recommendation and thinking control.
* [[model-benchmarks-and-evaluations]] — *Deprecated.* Former benchmark table; superseded by [[model-catalog]].

### 5. LLM Sidecar & Process Supervision
* [[llama-server-supervisor]] — `llama.cpp` sidecar child process supervisor, port allocation, health-check polling, and crash recovery.
* [[llm-streaming-and-ipc-protocol]] — Real-time token streaming architecture over Tauri v2 typed IPC Channels with SSE parsing.

### 6. User Interface & Editor
* [[tri-pane-notebooklm-ui]] — Tri-pane desktop interface layout (Panel 1: Sources, Panel 2: Canvas, Panel 3: Chat/Inspector).
* [[tiptap-editor-and-citation-chips]] — TipTap editor, Markdown bridge (marked/turndown), Cite/Verify bubble, citation chips and hover cards.
* [[theming-and-tooltips]] — Light/dark design tokens, palette mirroring, and the tooltip-first UI convention.
* [[comprehensive-research-workflow-plan]] — End-to-end research workflow audit, highlight-gated verification, and five high-value roadmap expansions.

### 7. Packaging & Distribution
* [[cross-platform-matrix]] — Binary packaging matrix (macOS aarch64/x86_64, Windows, Linux) and pre-compiled corpus distribution.

---

## Document Header Specification (For Agents)

Every note in this vault must maintain the following YAML frontmatter header format:

```yaml
---
id: <kebab-case-identifier>
title: "<Human Readable Document Title>"
aliases: ["<Alias 1>", "<Alias 2>"]
tags: [<subsystem-tag>, <domain-tag>]
created: YYYY-MM-DD
updated: YYYY-MM-DD
status: draft | stable | empirical-test | deprecated
prerequisites:
  - "[[prerequisite-document]]"
related_docs:
  - "[[related-document-1]]"
  - "[[related-document-2]]"
affected_components:
  - "src-tauri/src/..."
  - "src/..."
summary: >-
  2-3 sentence executive summary of the document purpose and constraints.
---
```
