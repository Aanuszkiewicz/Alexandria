# Alexandria

> **Own your intelligence.**  
> *Zero-network, privacy-first desktop research studio engineered for local knowledge synthesis, evidence-grounded question answering, and exploratory note-taking.*

**Alexandria** brings a NotebookLM-style synthesis workflow to local consumer hardware without sending telemetry, queries, or documents to remote cloud servers. All human knowledge (the full English Wikipedia corpus) and local quantized inference live directly on your machine.

---

## Key Features

- **Tri-Pane Workspace:**
  - **Panel 1 (Sources & Scope):** Toggle Global Wikipedia grounding (9.45M passages across Stratum A deep articles and Stratum B lead paragraphs), pin specific Wikipedia articles (`[[Article Title]]`) to bias retrieval, and manage project documents.
  - **Panel 2 (Notebook Canvas):** TipTap rich WYSIWYG block editor with interactive `[1]` citation chips, `[[WikiLinks]]`, inline math, and live claim verification against local indexes.
  - **Panel 3 (Research Chat):** Conversational assistant backed by local quantized LLM inference (`llama.cpp` sidecar) that cites exact Wikipedia passages and allows instant insertion into the active note canvas.
- **Dual-Path Hybrid Retrieval:**
  - Lexical full-text search via **Tantivy** with BM25 scoring and exact field boosts (Title 3.0×, Section 1.5×, Text 1.0×).
  - Dense vector ANN search via **LanceDB** with 256-dimensional Matryoshka SQ8 quantized embeddings.
  - Merged via **Reciprocal Rank Fusion (RRF)** ($k_{\text{rrf}} = 60$) and reranked using a lightweight **FlashRank** cross-encoder down to the Top 5 grounded passages.
- **Hardware-Adaptive Inference:**
  - Auto-probes host hardware (macOS `sysctl`, Windows DXGI, Linux `/proc/meminfo`).
  - Dynamically configures the optimal tier:
    - **Tier 1 (Lean, < 12 GB RAM):** 3B LLM (Q4_K_M) + 4k context window.
    - **Tier 2 (Standard, 12–24 GB RAM):** 7B LLM (Q4_K_M) + 8k context window (e.g. Apple Silicon M-series 16GB baseline).
    - **Tier 3 (Max Reasoning, > 24 GB RAM):** 14B LLM (Q4_K_M) + 16k context window.
- **Local SQLite State:**
  - Embedded `data/app_state.sqlite` with debounced auto-save for user notebooks, pinned sources, and custom notes.

---

## Architectural Decoupling

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Tauri v2 Desktop Runtime                        │
├───────────────────────────────────┬────────────────────────────────────┤
│           Frontend (UI)           │        Native Rust Backend         │
│  React 19 + TipTap + Tailwind     │  Tauri Commands & Tokio Async      │
│                                   │                                    │
│  • Sources Drawer (Panel 1)       │  • Hardware Profiler (sysctl/DXGI) │
│  • Grounded TipTap Canvas (P2)    │  • Tantivy BM25 Lexical Index      │
│  • Research Chat (Panel 3)        │  • LanceDB SQ8 Vector Table        │
│  • Interactive Evidence Cards     │  • RRF Fusion + FlashRank Rerank   │
│  • `[[WikiLink]]` Autocomplete    │  • AppStateStore (SQLite 3)        │
└─────────────────┬─────────────────┴──────────────────┬─────────────────┘
                  │                                    │
                  ▼                                    ▼
       Local Loopback HTTP / IPC             Managed Child Process
┌───────────────────────────────────┐   ┌────────────────────────────────┐
│   Streaming Inference Client      │──▶│  `llama-server` (Sidecar)      │
│   (Server-Sent Events / SSE)      │   │  Dynamic loopback port (127.0.0.1)│
└───────────────────────────────────┘   └────────────────────────────────┘
```

---

## Repository Structure

```
├── src/                          # React 19 Frontend
│   ├── components/
│   │   ├── editor/              # TipTap Canvas & Citation Chips
│   │   ├── chat/                # Research Chat & Inspector
│   │   ├── sources/             # Sources Drawer & Scope Selector
│   │   └── evidence/            # Evidence Card modal
│   ├── services/
│   │   └── tauri.ts             # Typed Tauri IPC communication bridge
│   └── types/                   # TypeScript interfaces & domain models
├── src-tauri/                    # Native Rust Backend Core
│   ├── src/
│   │   ├── profiler/            # Hardware profiler & 3-tier memory matrix
│   │   ├── storage/
│   │   │   ├── tantivy.rs       # BM25 full-text inverted index
│   │   │   ├── lance.rs         # Embedded LanceDB SQ8 vector storage
│   │   │   └── state.rs         # SQLite (app_state.sqlite) store
│   │   ├── retrieval/           # Hybrid search, RRF fusion, FlashRank
│   │   ├── sidecar.rs           # LlamaServerSupervisor process watchdog
│   │   ├── generation/          # Grounded prompt builder & HTTP client
│   │   └── lib.rs               # Typed Tauri IPC command registration
│   └── examples/
│       └── ingest_corpus.rs     # Offline vector/lexical corpus builder
├── tools/
│   ├── ingest/
│   │   └── wikipedia_parser.py  # Stratum A/B Wikipedia XML parser
│   └── benchmark/               # Empirical verification benchmarks (Q1-Q4)
└── knowledge_base/               # Authoritative Obsidian Knowledge Base
    ├── index.md                 # Master Map of Content (MOC)
    ├── architecture/            # Decoupled system blueprints
    ├── storage/                 # LanceDB, Tantivy, and SQLite schemas
    ├── retrieval/               # RRF and FlashRank algorithms
    ├── generation/              # Citation rules & prompt specifications
    ├── hardware/                # Apple Silicon & PC memory budgets
    └── research/                # Empirical verification records
```

---

## Quickstart & Setup

### 1. Prerequisites

- **Node.js:** v20.x or higher
- **Rust:** 1.80+ (`rustup toolchain install stable`)
- **Protocol Buffers (`protoc`):** Required by `lance-encoding` (`~/.cargo/bin/protoc`)

### 2. Install Dependencies

```bash
# Install frontend packages
npm install
```

### 3. Frontend Development (Browser Preview)

Run Vite dev server with built-in mock fallbacks:

```bash
npm run dev
```

Build production bundle:

```bash
npm run build
```

### 4. Running the Native Desktop Application

Launch the full Tauri v2 desktop application with native Rust backend:

```bash
npm run tauri dev
```

### 5. Running Ingestion & Tests

```bash
# Ingest sample corpus into LanceDB and Tantivy
cargo run --manifest-path src-tauri/Cargo.toml --example ingest_corpus

# Run Rust unit and integration test suite (12 tests)
cargo test --manifest-path src-tauri/Cargo.toml

# Run empirical verification benchmarks
python3 tools/benchmark/verify_q2_directml.py
python3 tools/benchmark/verify_q3_matryoshka_recall.py
python3 tools/benchmark/verify_q4_metal_kv_fragmentation.py
```

---

## Hardware & Privacy Guarantees

| Constraint | Specification | Verification Status |
| :--- | :--- | :--- |
| **Network Boundary** | Zero outbound network calls; 100% airgapped | Verified |
| **Peak Runtime Memory** | $\le 11.0\text{ GB}$ on 16 GB Apple Silicon M5 baseline | Verified (Zero swap delta) |
| **Disk Footprint** | $\le 16.0\text{ GB}$ total corpus storage (LanceDB SQ8 + Tantivy) | Verified |
| **Lexical Index RSS** | $< 350\text{ MB}$ Tantivy resident memory | Verified (47.83 MB peak RSS) |
| **Vector Recall** | $\ge 94\%$ MRR@10 retention at 256 dimensions | Verified (98.06% retention) |

---

## Obsidian Knowledge Base

All design specifications, empirical test results, and mathematical models are documented in `knowledge_base/`. Open the directory directly as a vault in [Obsidian](https://obsidian.md) starting at `knowledge_base/index.md`.
