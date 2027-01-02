# Development guide

How to run Alexandria from source, how it's put together, and how to build a library. To just use the app, see [Try the beta](../README.md#try-the-beta). Run every command from the root of the repository.

## Setup

### Prerequisites

- **Node.js:** v20.x or higher
- **Rust:** 1.80+ (`rustup toolchain install stable`)
- **Protocol Buffers (`protoc`):** Required by `lance-encoding` (`brew install protobuf`)
- **`llama-server`:** run `scripts/fetch-engine.sh`. It downloads the pinned llama.cpp build, checks it, and puts it where dev builds and app bundles look.

### Install Dependencies

```bash
# Install frontend packages
npm install
```

### Frontend Development (Browser Preview)

Run Vite dev server with built-in mock fallbacks:

```bash
npm run dev
```

Build production bundle:

```bash
npm run build
```

### Running the Native Desktop Application

Launch the full Tauri v2 desktop application with native Rust backend:

```bash
npm run tauri dev
```

### Running Ingestion & Tests

You don't need any of this to use the app: it downloads the Vital Articles library on first run. These commands build a library yourself.

Article text comes from Wikimedia's [Structured Wikipedia](https://huggingface.co/datasets/wikimedia/structured-wikipedia) dataset: every English article, already split into sections, in 86 Parquet files (~37 GB). Download it once:

```bash
pip install -U huggingface_hub pyarrow
hf download wikimedia/structured-wikipedia --repo-type dataset \
    --include "enwiki/data/*" --local-dir data/ingest/structured-wikipedia     # resumable
```

Files are sorted by last edit, not by article, so every build reads all of them (a few minutes per pass).

```bash
# First library: Wikipedia's ~10,000 Vital Articles (levels 1-4), indexed in full
python3 tools/ingest/list_vital_articles.py data/ingest/vital_articles.list.jsonl    # the list only, a few minutes
python3 tools/ingest/structured_wikipedia.py data/ingest/structured-wikipedia data/ingest/vital_chunks.jsonl \
    --only data/ingest/vital_articles.list.jsonl --deep --articles-out data/ingest/vital_articles.jsonl
cargo run --release --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- \
    --gpu --install-encoders --fresh --input data/ingest/vital_chunks.jsonl --data-dir data

# Wikipedia Medium: every article's introduction, plus the Vital Articles in full, as a second
# library you can switch to in the app. Not yet built end to end: expect a day or two and a large
# output. For Wikipedia Large, use --deep instead of --deep-list and the id full-en-v1.
mkdir -p data/libraries/medium-en-v1 && ln -s ../../encoders data/libraries/medium-en-v1/encoders
python3 tools/ingest/structured_wikipedia.py data/ingest/structured-wikipedia data/ingest/medium_chunks.jsonl \
    --deep-list data/ingest/vital_articles.list.jsonl
cargo run --release --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- \
    --gpu --fresh --input data/ingest/medium_chunks.jsonl --data-dir data/libraries/medium-en-v1

# Or the 65-passage sample corpus (quick, for development)
cargo run --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- --install-encoders --fresh

# Full Wikipedia, then embed on the GPU (~60 passages/s on M5). Lead section of every article by
# default; --deep for full text, or --deep-list LIST for listed articles in full and the rest by lead.
python3 tools/ingest/structured_wikipedia.py data/ingest/structured-wikipedia chunks.jsonl \
    --articles-out articles.jsonl
cargo run --release --manifest-path src-tauri/Cargo.toml --example ingest_corpus -- \
    --gpu --install-encoders --fresh --input chunks.jsonl --data-dir /path/to/output

# Package the built library for distribution (one .tar + SHA-256, with attribution.tsv,
# LICENSE and a dataset card), then upload it (see docs/publishing-a-library.md)
cargo run --release --manifest-path src-tauri/Cargo.toml --example package_library -- \
    --raw data/ingest/vital_articles.jsonl --out data/dist --data-dir data

# Search diagnostics
cargo run --release --manifest-path src-tauri/Cargo.toml --example search_eval                        # right passage found? 300 questions
cargo run --release --manifest-path src-tauri/Cargo.toml --example time_query -- "your question"     # latency
cargo run --release --manifest-path src-tauri/Cargo.toml --example explain_query -- "your question"  # BM25 / dense / final
cargo run --release --manifest-path src-tauri/Cargo.toml --example ann_recall                        # vector index recall

# Benchmark Q3: search quality at 256 vs 768 dimensions, with model-written questions (~15 min first run)
cargo run --release --manifest-path src-tauri/Cargo.toml --example matryoshka_recall -- --data-dir data

# Answer quality: 77 fixed questions (30 from Wikipedia, 18 from sample documents, 19 it should
# decline, 10 only the model knows) through the app's own search and prompt. Run before and
# after changing a model, the prompt or search; --model ID picks a model, --only wiki|docs|none|general runs one part
cargo run --release --manifest-path src-tauri/Cargo.toml --example answer_eval

# Run Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Run the live-model tests (needs a chat model, data/bin/llama-server, and the sample corpus
# built with the encoders)
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored

# Spec-check scripts (synthetic or simulated data; see Targets and measurements)
python3 tools/benchmark/verify_q2_directml.py
python3 tools/benchmark/verify_q4_metal_kv_fragmentation.py
```

## Architecture

```
┌────────────────────────────────────────────────────────────────────────┐
│                        Tauri v2 Desktop Runtime                        │
├───────────────────────────────────┬────────────────────────────────────┤
│           Frontend (UI)           │        Native Rust Backend         │
│  React 19 + TipTap + Tailwind     │  Tauri Commands & Tokio Async      │
│                                   │                                    │
│  • Sources Drawer (Panel 1)       │  • Hardware Profiler (sysctl)      │
│  • Grounded TipTap Canvas (P2)    │  • LanceDB BM25 Keyword Index      │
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

## Repository structure

```
├── src/                          # React 19 frontend
│   ├── components/
│   │   ├── editor/              # TipTap note editor, citation chips, math
│   │   ├── chat/                # Research chat
│   │   ├── sources/             # Sources drawer, notes list, import
│   │   ├── evidence/            # Source passage and full-article view
│   │   ├── notebooks/           # Notebook switcher
│   │   ├── profile/             # Models, library picker, search encoders, system
│   │   ├── setup/               # First-run setup (library, model, encoders)
│   │   └── common/              # Citation hover cards, Markdown/math rendering, tooltips
│   ├── lib/                     # Chat sessions, citations, Markdown, drag-and-drop, theme
│   ├── services/tauri.ts        # Typed Tauri IPC bridge (with a browser mock)
│   └── types/                   # TypeScript domain types
├── src-tauri/                    # Rust backend
│   ├── src/
│   │   ├── lib.rs               # Tauri IPC commands, model downloads
│   │   ├── logging.rs           # Log file and problem reports
│   │   ├── library.rs           # Libraries: choose, download, verify, unpack
│   │   ├── sources.rs           # The user's own documents: import, indexing, search
│   │   ├── models.rs            # Local model catalog and active-model choice
│   │   ├── sidecar.rs           # llama-server supervisor (port, health, watchdog)
│   │   ├── profiler/            # RAM / chip detection for model recommendations
│   │   ├── storage/
│   │   │   ├── lance.rs         # LanceDB library table: vector, keyword and id search
│   │   │   ├── titles.rs        # Article titles: lookup and autocomplete (titles.sqlite)
│   │   │   └── state.rs         # SQLite app state (app_state.sqlite)
│   │   ├── retrieval/           # Hybrid search, RRF, ONNX encoders, reranker
│   │   └── generation/          # Grounded prompt builder and streaming client
│   ├── examples/
│   │   ├── ingest_corpus.rs     # Corpus builder (CPU or --gpu embedding)
│   │   ├── package_library.rs   # Packages a built library (.tar + SHA-256) for distribution
│   │   ├── library_install_check.rs  # Exercises library pause, resume and install
│   │   ├── search_eval.rs       # Does search find the right passage? 300 questions
│   │   ├── matryoshka_recall.rs  # Benchmark Q3: 256- vs 768-dim search quality on the real library
│   │   └── time_query.rs, explain_query.rs, ann_recall.rs  # Search diagnostics
cargo run --release --manifest-path src-tauri/Cargo.toml --example search_eval                        # right passage found? 300 questions
│   └── binaries/                # llama-server + dylibs for bundling (not committed)
├── tools/
│   ├── ingest/
│   │   ├── structured_wikipedia.py  # Wikimedia's Structured Wikipedia dataset → passages
│   │   ├── list_vital_articles.py   # Which articles are Vital Articles (MediaWiki API)
│   │   ├── wikipedia_parser.py  # Passage windowing; legacy wikitext/XML-dump parser
│   │   └── seed_*.py            # Small development corpora
│   └── benchmark/               # Spec-check scripts Q2-Q4 (synthetic or simulated data)
├── install.sh                    # Builds the app on this Mac and installs it
├── uninstall.sh                  # Removes it again, asking before deleting notes
├── scripts/fetch-engine.sh       # Downloads and checks the pinned llama.cpp engine
├── scripts/build-alpha.sh        # Builds the alpha .dmg with the library bundled
├── docs/media/                   # README demo
├── docs/features.md              # Full feature list
├── docs/development.md           # This guide
└── TESTERS.md                    # Notes for beta testers
```

## Targets and measurements

| Constraint | Specification | Status |
| :--- | :--- | :--- |
| **Network Boundary** | No telemetry or accounts. The app only connects to Hugging Face, for the search encoders and models you choose, and GitHub, for the library and a daily check for new versions (which can be turned off); source links open in your browser. Questions, notes and documents never leave the Mac | By design |
| **Peak Runtime Memory** | $\le 11.0\text{ GB}$ on 16 GB Apple Silicon M5 baseline | Target, not yet measured (the Q4 script simulates the KV cache with a 1.2 GB buffer and checks swap; it doesn't run llama.cpp) |
| **Disk Footprint** | Vital Articles library: 0.7 GB as packaged now (the keyword index is about 90 MB of it); 1.1 GB from the archive published before keyword search moved to LanceDB. Full-Wikipedia budget: $\le 16.0\text{ GB}$ | Measured for Vital Articles; full-Wikipedia budget untested |
| **Keyword Search** | The right passage in the top 30 | Measured with `search_eval` on the real library (293,101 passages, 300 model-written questions): keyword search alone has the exact source passage in its top 30 for 297 and first for 219, in about 40 ms; full search has it in the 6 it returns for 282. Keyword search with Tantivy, used before, managed 265 and 147 |
| **Vector Recall** | $\ge 94\%$ MRR@10 retention at 256 dimensions | Measured: 99.1% (MRR@10 0.965 vs 0.974), nomic-embed on 20,000 Vital Articles passages with 300 model-written questions |

The scripts behind these rows are in `src-tauri/examples/` and `tools/benchmark/`. `search_eval` measures keyword and full search on the real library; Q3 (`matryoshka_recall`) measures the real embedder on the real library; Q4 is simulated; Q2 checks hardcoded figures for a Windows DirectML port and doesn't apply to the Mac app. `ann_recall` measures the vector index's recall on the real library.
