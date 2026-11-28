# Alexandria

> **Own your intelligence.**  
> *Zero-network, privacy-first desktop research studio engineered for local knowledge synthesis, evidence-grounded question answering, and exploratory note-taking.*

**Alexandria** brings a NotebookLM-style synthesis workflow to local consumer hardware without sending telemetry, queries, or documents to remote cloud servers. All human knowledge (the full English Wikipedia corpus) and local quantized inference live directly on your machine.

---

## Key Features

- **Notebooks, like NotebookLM, but offline.** Each notebook has its own sources, notes and chats.
  - **Sources:** pin articles from your local library (title autocomplete). Choose whether answers search the whole library or **only your pinned sources**.
  - **Notes:** TipTap editor with Markdown storage, folders, inline rename, and `.md`/`.txt` import by drag-and-drop. Select text to **Cite** (inserts a `[n]` chip linked to the exact passage) or **Verify** (shows the closest passages).
  - **Chat:** streamed answers with `[n]` citations (hover to read the passage), a collapsible reasoning view for thinking models, **Stop** / **Regenerate**, and *Add to note*. Drag notes or sources into the chat to use them as context.
- **Light and dark mode**, with a tooltip-first, low-text interface.
- **Hybrid retrieval:** Tantivy BM25 + LanceDB vectors, fused with Reciprocal Rank Fusion and reranked with FlashRank.
- **Local models (llama.cpp):** pick from a current catalog. Qwen3.5 9B is the default on 16 GB Macs; Qwen3.5 4B and Qwen3.8 27B cover smaller and larger machines, alongside Gemma 4, DeepSeek R1 0528 (Qwen3 8B), Granite 4.1 and gpt-oss 20B. The picker shows which models fit your RAM; switching reloads the engine. Details: `knowledge_base/hardware/model-catalog.md`.
- **Local SQLite state** (`data/app_state.sqlite`) with debounced auto-save.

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

# Run Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Run the live-model tests (needs an installed model + data/bin/llama-server)
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored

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
