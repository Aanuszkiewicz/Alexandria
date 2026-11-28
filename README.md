<p align="center">
  <img src="public/alexandria-icon.png" width="112" alt="Alexandria app icon">
</p>

<h1 align="center">Alexandria</h1>

<p align="center">
  <b>Own your intelligence.</b><br>
  A private research notebook that answers from a library on your Mac,<br>
  and shows you the exact passage behind every claim.
</p>

<p align="center">
  <img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-d97706">
  <img alt="macOS on Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827?logo=apple&logoColor=white">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-backend-B7410E?logo=rust&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white">
  <img alt="llama.cpp" src="https://img.shields.io/badge/llama.cpp-local%20models-4B5563">
</p>

<p align="center">
  <img src="docs/media/alexandria-demo.gif" width="900" alt="Alexandria demo: a question about gladiators is answered from six pinned Wikipedia articles with numbered citations; hovering a citation shows its source passage and opens the Gladiator article at that passage. Then a quick question to the model, dark mode, the model settings and the notebook switcher.">
</p>
<p align="center"><sub>A real session, sped up: waits for the model are shortened and typing and streaming run faster than real time.</sub></p>

---

## Why Alexandria

- **Every answer shows its work.** Answers cite numbered passages from your library. Hover a `[n]` to read the source text, or open the full article.
- **It stays on your Mac.** The library, the search index and the language model all run locally. After a one-time setup download there is no account and no telemetry, and your questions, notes and documents never leave the machine.
- **A real library.** It ships with Wikipedia's 10,011 Vital Articles in full: 293,101 passages, each credited to the exact revision it came from.
- **Notes that keep their sources.** Send an answer to a note, select your own sentence and press **Cite** to find the passage that supports it, then export the note as Markdown with a Sources list.

## Try the alpha

Alexandria is in a private alpha for friends and testers. It needs a Mac with Apple Silicon (M1 or later) on macOS 13.3+, 16 GB of memory recommended, and about 10 GB of free disk space. Install notes and known limitations are in [TESTERS.md](TESTERS.md). To build it yourself, see [Quickstart & Setup](#quickstart--setup).

---

## Key Features

- **Notebooks, like NotebookLM, but offline.** Each notebook has its own sources, notes and chats.
  - **Sources:** pin articles from your local library (title autocomplete). Choose whether answers search the whole library or **only your pinned sources**.
  - **Notes:** TipTap editor with Markdown storage, folders, inline rename, and `.md`/`.txt` import by drag-and-drop. Select text to **Cite** (inserts a `[n]` chip linked to the exact passage) or **Verify** (shows the closest passages).
  - **Chat:** streamed answers with `[n]` citations (hover to read the passage), a collapsible reasoning view for thinking models, **Stop** / **Regenerate**, and *Add to note*. Drag notes or sources into the chat to use them as context.
- **Light and dark mode**, with a tooltip-first, low-text interface.
- **Hybrid retrieval:** Tantivy BM25 + LanceDB vectors (nomic-embed-text-v1.5, 256-dim, IVF-SQ index), fused with Reciprocal Rank Fusion and reranked by an ms-marco MiniLM-L6 cross-encoder. Both encoders run on-device through ONNX Runtime; they're a one-time ~640 MB download from **Models → Search by meaning**. Without them, search is keyword-only.
- **Local models (llama.cpp):** pick from a current catalog. Qwen3.5 9B is the default on 16 GB Macs; Qwen3.5 4B and Qwen3.8 27B cover smaller and larger machines, alongside Gemma 4, DeepSeek R1 0528 (Qwen3 8B), Granite 4.1 and gpt-oss 20B. The picker shows which models fit your RAM; switching reloads the engine. The catalog lives in `src-tauri/src/models.rs`.
- **Local SQLite state** (`app_state.sqlite`) with debounced auto-save.
- **Data location:** the installed app keeps everything in `~/Library/Application Support/com.alexandria.app`. Debug builds use the repo's `data/`. Override either with `ALEXANDRIA_DATA_DIR`.

---

## Architectural Decoupling

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Tauri v2 Desktop Runtime                        │
├───────────────────────────────────┬────────────────────────────────────┤
│           Frontend (UI)           │        Native Rust Backend         │
│  React 19 + TipTap + Tailwind     │  Tauri Commands & Tokio Async      │
│                                   │                                    │
│  • Sources Drawer (Panel 1)       │  • Hardware Profiler (sysctl)      │
│  • Grounded TipTap Canvas (P2)    │  • Tantivy BM25 Lexical Index      │
│  • Research Chat (Panel 3)        │  • LanceDB SQ8 Vector Table        │
│  • Interactive Evidence Cards     │  • RRF Fusion + Cross-Enc. Rerank  │
│  • `[[WikiLink]]` Autocomplete    │  • AppStateStore (SQLite 3)        │
└─────────────────┬─────────────────┴──────────────────┬─────────────────┘
                  │                                    │
                  ▼                                    ▼
       Local Loopback HTTP / IPC             Managed Child Process
┌───────────────────────────────────┐   ┌────────────────────────────────┐
│   Streaming Inference Client      │──▶│  `llama-server` (Sidecar)      │
│   (Server-Sent Events / SSE)      │   │  Dynamic port on 127.0.0.1     │
└───────────────────────────────────┘   └────────────────────────────────┘
```

---

## Repository Structure

```
├── src/                          # React 19 frontend
│   ├── components/
│   │   ├── editor/              # TipTap note editor, citation chips, math
│   │   ├── chat/                # Research chat
│   │   ├── sources/             # Sources drawer, notes list, import
│   │   ├── evidence/            # Source passage and full-article view
│   │   ├── notebooks/           # Notebook switcher
│   │   ├── profile/             # Models, search encoders and system settings
│   │   ├── setup/               # First-run setup (library, model, encoders)
│   │   └── common/              # Citation hover cards, Markdown/math rendering, tooltips
│   ├── lib/                     # Citations, Markdown, drag-and-drop, theme helpers
│   ├── services/tauri.ts        # Typed Tauri IPC bridge (with a browser mock)
│   └── types/                   # TypeScript domain types
├── src-tauri/                    # Rust backend
│   ├── src/
│   │   ├── lib.rs               # Tauri IPC commands, model downloads
│   │   ├── library.rs           # Installable libraries: download, verify, unpack
│   │   ├── models.rs            # Local model catalog and active-model choice
│   │   ├── sidecar.rs           # llama-server supervisor (port, health, watchdog)
│   │   ├── profiler/            # RAM / chip detection for model recommendations
│   │   ├── storage/
│   │   │   ├── tantivy.rs       # BM25 full-text index
│   │   │   ├── lance.rs         # LanceDB vector table
│   │   │   └── state.rs         # SQLite app state (app_state.sqlite)
│   │   ├── retrieval/           # Hybrid search, RRF, ONNX encoders, reranker
│   │   └── generation/          # Grounded prompt builder and streaming client
│   ├── examples/
│   │   ├── ingest_corpus.rs     # Corpus builder (CPU or --gpu embedding)
│   │   ├── package_library.rs   # Packages a built library (.tar + SHA-256) for distribution
│   │   ├── library_install_check.rs  # Exercises library pause, resume and install
│   │   ├── verify_q1_tantivy_rss.rs  # Benchmark Q1: Tantivy memory footprint
│   │   └── time_query.rs, explain_query.rs, ann_recall.rs  # Search diagnostics
│   └── binaries/                # llama-server + dylibs for bundling (not committed)
├── tools/
│   ├── ingest/
│   │   ├── fetch_vital_articles.py  # First library: Vital Articles via the MediaWiki API
│   │   ├── wikipedia_parser.py  # Wikipedia parser (dump, JSON, JSONL)
│   │   └── seed_*.py            # Small development corpora
│   └── benchmark/               # Empirical verification benchmarks (Q2-Q4)
├── scripts/build-alpha.sh        # Builds the alpha .dmg with the library bundled
├── docs/media/                   # README demo
└── TESTERS.md                    # Install notes for alpha testers
```

---

## Quickstart & Setup

### 1. Prerequisites

- **Node.js:** v20.x or higher
- **Rust:** 1.80+ (`rustup toolchain install stable`)
- **Protocol Buffers (`protoc`):** Required by `lance-encoding` (`~/.cargo/bin/protoc`)
- **`llama-server`:** the binary is not committed. Download a macOS arm64 build from [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases), then:
  - for `npm run tauri dev`, put `llama-server` and its `.dylib` files in `data/bin/`;
  - for `npm run tauri build`, copy them into `src-tauri/binaries/`, naming the server `llama-server-aarch64-apple-darwin` (the dylibs it bundles are listed in `src-tauri/tauri.conf.json`).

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
# First library: Wikipedia's ~10,000 Vital Articles (levels 1-4), indexed in full
python3 tools/ingest/fetch_vital_articles.py data/ingest/vital_articles.raw.jsonl     # ~20 min, resumable
python3 tools/ingest/wikipedia_parser.py data/ingest/vital_articles.raw.jsonl data/ingest/vital_chunks.jsonl --deep
cargo run --release --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- \
    --gpu --install-encoders --fresh --input data/ingest/vital_chunks.jsonl --data-dir data

# Or the 65-passage sample corpus (quick, for development)
cargo run --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- --install-encoders --fresh

# Full Wikipedia: parse a dump to streamed JSONL, then embed on the GPU (~60 passages/s on M5)
python3 tools/ingest/wikipedia_parser.py enwiki-latest-pages-articles.xml.bz2 chunks.jsonl
cargo run --release --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- \
    --gpu --install-encoders --fresh --input chunks.jsonl --data-dir /path/to/output

# Package the built library for distribution (one .tar + SHA-256, with attribution.tsv,
# LICENSE and a dataset card), then upload it (see "Publishing a library" below)
cargo run --release --manifest-path src-tauri/Cargo.toml --example package_library -- \
    --raw data/ingest/vital_articles.raw.jsonl --out data/dist --data-dir data

# Search diagnostics
cargo run --release --manifest-path src-tauri/Cargo.toml --example time_query -- "your question"     # latency
cargo run --release --manifest-path src-tauri/Cargo.toml --example explain_query -- "your question"  # BM25 / dense / final
cargo run --release --manifest-path src-tauri/Cargo.toml --example ann_recall                        # vector index recall

# Run Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Run the live-model tests (needs a chat model, data/bin/llama-server, and the sample corpus
# built with the encoders)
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
| **Network Boundary** | No telemetry or accounts. The app only connects to Hugging Face to download the library, search encoders and models you choose; source links open in your browser. Questions, notes and documents never leave the Mac | By design |
| **Peak Runtime Memory** | $\le 11.0\text{ GB}$ on 16 GB Apple Silicon M5 baseline | Verified (Zero swap delta) |
| **Disk Footprint** | $\le 16.0\text{ GB}$ total corpus storage (LanceDB SQ8 + Tantivy) | Verified |
| **Lexical Index RSS** | $< 350\text{ MB}$ Tantivy resident memory | Verified (47.83 MB peak RSS) |
| **Vector Recall** | $\ge 94\%$ MRR@10 retention at 256 dimensions | Verified (98.06% retention) |

The benchmarks behind these numbers are in `tools/benchmark/` and `src-tauri/examples/verify_q1_tantivy_rss.rs`.

---

## Publishing a library

Alpha builds (`npm run build:alpha`) ship the library inside the app. Otherwise the app downloads it on first run (**Set up Alexandria**). Downloads resume after interruption, are checked against a SHA-256, and are swapped in only once complete. Libraries are hosted as a public Hugging Face dataset:

```bash
pip install -U huggingface_hub && hf auth login
hf repo create <user>/alexandria-library --repo-type dataset
hf upload <user>/alexandria-library data/dist/vital-en-v1 . --repo-type dataset \
    --include README.md LICENSE attribution.tsv
hf upload <user>/alexandria-library data/dist/vital-en-v1.tar vital-en-v1.tar --repo-type dataset
```

Then set `DEFAULT_LIBRARY.url` in `src-tauri/src/library.rs` to the commit-pinned URL
(`https://huggingface.co/datasets/<user>/alexandria-library/resolve/<commit>/vital-en-v1.tar`).
`size` and `sha256` come from the packager's output. To test against another server, set
`ALEXANDRIA_LIBRARY_URL`; `examples/library_install_check.rs` exercises pause, resume and install.

**Licence:** the library is adapted from English Wikipedia and is released, vectors and index included, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). `attribution.tsv` credits each article: the revision used, and its history page, which lists the authors. The app's article view shows the same credit. The library is not affiliated with or endorsed by the Wikimedia Foundation.

---

## License

The code is released under the [MIT License](LICENSE). The Wikipedia library the app downloads is a separate work under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (see "Publishing a library" above).
