# GEMINI.md — Agent Directives & Operational Playbook

> **Project:** Alexandria — Own your intelligence  
> **Repository:** `https://github.com/Aanuszkiewicz/Alexandria.git` (`/Users/alex/Desktop/Projects/Notebook`)  
> **Knowledge Base Root:** `knowledge_base/` (Obsidian Vault)

---

## 1. Prime Directive & System Mission

You are developing **Alexandria** (*"Own your intelligence"*), a zero-network, privacy-first desktop application engineered for local knowledge synthesis, evidence-grounded question answering, and exploratory note-taking. It runs entirely on local consumer hardware without sending telemetry, queries, or documents to remote servers.

### Hardware & Resource Boundaries
- **Baseline Target:** Apple Silicon Mac (M5 baseline, 16 GB Unified Memory).
- **Disk Footprint Envelope:** $\le 16.0\text{ GB}$ total disk footprint for baseline corpus index.
- **Runtime Memory Envelope:** $\le 11.0\text{ GB}$ peak runtime RAM/VRAM usage under standard workloads.
- **Zero Network Mandate:** Strictly local execution. Under no circumstances may code initiate outbound network requests, cloud telemetry, or remote API calls.

---

## 2. Mandatory Obsidian Knowledge Base Protocol

All institutional knowledge, design specifications, mathematical models, architectural contracts, and component schemas are permanently stored in the **Obsidian Knowledge Base** inside `knowledge_base/`.

### The Core Knowledge Pillars
1. **Never Re-research or Rewrite Known Logic:**
   Before asking questions, researching algorithms, or designing component implementations, you **MUST** consult the relevant notes in `knowledge_base/`. The logic, formulas, and schemas recorded there are authoritative.
2. **Mandatory Documentation on Logic Creation or Mutation:**
   Whenever you introduce, adjust, refine, or implement any system architecture, API schema, database structure, mathematical formula, or hardware profile, you **MUST** create or update the corresponding document in `knowledge_base/`.
3. **Master Index (MOC):**
   The central entrypoint is `knowledge_base/index.md`. Keep this Map of Content updated whenever new documentation files are added.

### Required Document Header Specification (YAML Frontmatter)
Every single document in `knowledge_base/` must begin with the standard YAML frontmatter header:

```yaml
---
id: <kebab-case-unique-identifier>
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

### Wikilink & Cross-Referencing Rules
- Use Obsidian-style double bracket wikilinks (`[[document-name]]` or `[[document-name#Section]]`).
- Cross-link related concepts bi-directionally (e.g. `[[reciprocal-rank-fusion]]` links to `[[dual-path-hybrid-search]]` and vice versa).
- Ensure references point to existing document filenames (omitting the `.md` extension).

---

## 3. Knowledge Base Sitemap (Authoritative Reference)

| Subsystem | Document Path | Key Contents |
| :--- | :--- | :--- |
| **MOC / Index** | `knowledge_base/index.md` | Master Map of Content linking all subsystems. |
| **Architecture** | `knowledge_base/architecture/system-overview.md` | Tauri v2, native Rust core, React 19, TipTap, sidecar layout. |
| **Storage (Corpus)** | `knowledge_base/storage/stratified-corpus-storage.md` | Blueprint B: Stratum A (550k deep) + Stratum B (6.25M leads). |
| **Storage (LanceDB)** | `knowledge_base/storage/lancedb-and-arrow-schema.md` | `WikiChunkRecord` Arrow schema, 256-dim SQ8 vectors, zstd compression. |
| **Storage (Tantivy)** | `knowledge_base/storage/tantivy-bm25-lexical-index.md` | BM25 index, field weights (Title: 3.0, Section: 1.5, Text: 1.0). |
| **Retrieval (Flow)** | `knowledge_base/retrieval/dual-path-hybrid-search.md` | Parallel Dense + Lexical search flow (30 + 30 candidates). |
| **Retrieval (RRF)** | `knowledge_base/retrieval/reciprocal-rank-fusion.md` | Reciprocal Rank Fusion formula ($k_{\text{rrf}} = 60$), Top 40 merging. |
| **Retrieval (Rerank)** | `knowledge_base/retrieval/reranking-and-context-selection.md` | FlashRank (pruned MiniLM-L-2-v2 ONNX CPU) $\to$ Top 5 passages. |
| **Generation (Prompt)**| `knowledge_base/generation/grounded-prompt-specification.md`| Grounding system prompt, citation markers `[1]`, evidence fallback. |
| **Hardware (Profiles)**| `knowledge_base/hardware/hardware-profiling-and-memory-matrix.md`| macOS sysctl, Windows DXGI, Linux /proc/meminfo; Tiers 1, 2, 3. |
| **Hardware (Budget)**  | `knowledge_base/hardware/apple-silicon-memory-budget.md` | M5 16GB RAM budget (Qwen2.5-7B, KV-cache, LanceDB, safety buffer). |
| **Sidecar (Supervisor)**| `knowledge_base/sidecar/llama-server-supervisor.md`| `LlamaServerSupervisor` Rust struct, health-check, watchdog. |
| **Frontend (Tri-Pane)** | `knowledge_base/frontend/tri-pane-notebooklm-ui.md` | Sources Drawer, Note Canvas, Research Chat panels. |
| **Frontend (Editor)**  | `knowledge_base/frontend/tiptap-editor-and-citation-chips.md`| TipTap editor, `CitationBadge` `[1]`, Evidence Card, `[[WikiLinks]]`. |
| **Packaging**          | `knowledge_base/packaging/cross-platform-matrix.md` | macOS (.dmg), Windows (.msi), Linux (.AppImage); corpus distribution. |
| **Empirical Tests**    | `knowledge_base/research/open-empirical-verification-items.md`| Tantivy RSS, DirectML latency, Matryoshka recall, Metal KV fragmentation. |
| **Roadmap**            | `knowledge_base/roadmap/delivery-milestones.md` | Stages 1, 2, and 3 implementation plan. |

---

## 4. Architectural Directives

1. **Native Core (Tauri v2 + Rust):**
   - The Rust backend manages all high-performance storage, retrieval, and process supervision.
   - Use typed Tauri commands (`tauri::command`) with JSON serialization for frontend communication.
   - Use `tokio` for async runtimes and streaming IPC events to the UI.
   - **No panics or unwraps in production paths:** Always propagate errors cleanly using `Result<T, AppError>`.

2. **Inference Sidecar (`llama-server`):**
   - Managed strictly via `LlamaServerSupervisor`.
   - Runs on a dynamic loopback port (`127.0.0.1:{port}`).
   - Health endpoint `/health` must be polled and confirmed before routing generation requests.
   - If the sidecar terminates unexpectedly, the supervisor handles auto-recovery.

3. **Storage & Ingestion:**
   - Vector database: LanceDB embedded Rust with 256-dim SQ8 quantization.
   - Lexical index: Tantivy with BM25 scoring and exact field boosts.
   - Application state: SQLite (`app_state.sqlite`) for user notebooks, saved notes, custom document imports, and pinned sources.

4. **Frontend UI (React 19 + TipTap + Tailwind):**
   - Strictly avoid terminal/CLI jargon in the UI. The interface is tailored for writers, researchers, and non-technical knowledge workers.
   - The editor must treat citations `[1]` as first-class interactive chips that pop open Evidence Cards on click.
   - Support `[[Article Name]]` autocompletion linked to the local Tantivy index.

---

## 5. Development Workflow & Commands

- **Frontend Development:** `npm run dev` / `npm run build`
- **Tauri Application:** `npm run tauri dev` / `cargo tauri dev`
- **Rust Backend Testing:** `cargo test --manifest-path src-tauri/Cargo.toml`
- **Obsidian Vault:** Open `knowledge_base/` as a vault directly in Obsidian.
