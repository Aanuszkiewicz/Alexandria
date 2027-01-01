<p align="center">
  <img src="public/alexandria-icon.png" width="112" alt="Alexandria app icon">
</p>

<h1 align="center">Alexandria</h1>

<p align="center"><strong>Own your library.</strong></p>

<p align="center">
  An open-source research notebook that runs entirely on your Mac.<br>
  No account, no cloud, no subscription.
</p>

<p align="center">
  <img alt="Status: beta" src="https://img.shields.io/badge/status-beta-d97706">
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
- **It stays on your Mac.** The library, the search index and the language model all run locally. It goes online only to download the library and models you choose and to check for a new version (which you can turn off). There is no account and no telemetry, and your questions, notes and documents never leave the machine.
- **A real library.** It comes with Wikipedia Small, the 10,011 Vital Articles in full: 293,101 passages, each credited to the exact revision it came from.
- **Notes that keep their sources.** Send an answer to a note, select your own sentence and press **Cite** to find the passage that supports it, then export the note as Markdown with a Sources list.

## Try the beta

You need a Mac with Apple Silicon (M1 or later) on macOS 13.3 or later. 16 GB of memory is recommended; 8 GB works with a smaller model. The beta is built on your own Mac with one script: see [Install on your Mac](#install-on-your-mac). A ready-made, notarized app will come with the full release.

Found a problem? **Settings → System → Report a problem** prepares a report you can post as a [GitHub issue](https://github.com/Aanuszkiewicz/Alexandria/issues).

---

## Key Features

- **Notebooks, like NotebookLM, but offline.** Each notebook has its own sources, notes and chats.
  - **Sources:** add your own documents (`.pdf`, `.md`, `.txt`), or turn a note into a source. Library answers search them together with Wikipedia and cite them the same way. Pin library articles too, and choose whether answers search everything or **only the listed sources**.
  - **Notes:** TipTap editor with Markdown storage, folders, inline rename, and `.md`/`.txt` import by drag-and-drop. Select text to **Cite** (inserts a `[n]` chip linked to the exact passage) or **Verify** (shows the closest passages).
  - **Chat:** streamed answers with `[n]` citations (hover to read the passage), a collapsible reasoning view for thinking models, **Stop** / **Regenerate**, and *Add to note*. Drag notes or sources into the chat to use them as context. Switch each question between **Library** (cited) and **Model** (no library).
  - **Many chats at once:** answers keep being written while you move between chats and notebooks. ⌘K finds any chat in any notebook, ⌘N starts one, ⌘⇧[ and ⌘⇧] step through them. Each chat keeps its unsent text and its place.
- **Choose your library** under **Settings → Library**. Each lives in its own folder, `libraries/<id>/`, in the data location below.
- **Light and dark mode**, with a tooltip-first, low-text interface. Make everything larger or smaller with ⌘+ and ⌘−, or in **Settings → System**.
- **Hybrid retrieval:** Tantivy BM25 + LanceDB vectors (nomic-embed-text-v1.5, 256-dim, IVF-SQ index), fused with Reciprocal Rank Fusion and reranked by an ms-marco MiniLM-L6 cross-encoder. Both encoders run on-device through ONNX Runtime; they're a one-time ~640 MB download from **Models → Search by meaning**. Without them, search is keyword-only.
- **Local models (llama.cpp):** pick from a current catalog. Qwen3.5 9B is the default on 16 GB Macs; Qwen3.5 4B and Qwen3.8 27B cover smaller and larger machines, alongside Gemma 4, DeepSeek R1 0528 (Qwen3 8B), Granite 4.1 and gpt-oss 20B. The picker shows which models fit your RAM; switching applies to every chat, old and new, and an answer being written starts over on the new model. The catalog lives in `src-tauri/src/models.rs`.
- **Local SQLite state** (`app_state.sqlite`) with debounced auto-save.
- **Nothing left running:** the model server is tied to the app by a pipe that the system closes however the app ends (quit, crash or force quit), and stops when it does.
- **Checked downloads:** every model is pinned to an exact version and compared with its published SHA-256 before it's used.
- **Problem reports:** **Settings → System** builds a report you can read, copy and post yourself. It leaves out questions, notes and documents, and the app never sends it.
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
│   │   ├── matryoshka_recall.rs  # Benchmark Q3: 256- vs 768-dim search quality on the real library
│   │   └── time_query.rs, explain_query.rs, ann_recall.rs  # Search diagnostics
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
└── TESTERS.md                    # Notes for beta testers
```

---

## Quickstart & Setup

### Install on your Mac

You need a Mac with Apple Silicon on macOS 13.3 or later, and about 25 GB of free disk space for the build.

```bash
git clone https://github.com/Aanuszkiewicz/Alexandria.git
cd Alexandria
./install.sh
```

The script asks before installing any missing build tool (Node.js, Rust, Protocol Buffers), downloads the model engine and checks it against its published checksum, builds the app and puts it in Applications. The first build can take 10 to 20 minutes. Because the app is built on your own Mac, macOS opens it without a security warning.

On first launch, Alexandria downloads its Wikipedia library (1 GB), suggests a language model that suits your Mac and lets you pick another.

Once a day the app asks GitHub whether there's a new version and shows a notice if so (turn this off in **Settings → System**). To update, quit the app and run `git pull && ./install.sh`; your notes, chats and models are kept.

#### Uninstall

Quit the app and run `./uninstall.sh` in the folder you cloned. It lists what it will remove and how much space that takes, then asks before deleting the app, library and models. It asks separately about your notes and chats, and keeps them unless you say yes.

The rest of this section is for development.

### 1. Prerequisites

- **Node.js:** v20.x or higher
- **Rust:** 1.80+ (`rustup toolchain install stable`)
- **Protocol Buffers (`protoc`):** Required by `lance-encoding` (`brew install protobuf`)
- **`llama-server`:** run `scripts/fetch-engine.sh`. It downloads the pinned llama.cpp build, checks it, and puts it where dev builds and app bundles look.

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

# Spec-check scripts (synthetic or simulated data; see Hardware & Privacy Guarantees)
python3 tools/benchmark/verify_q2_directml.py
python3 tools/benchmark/verify_q4_metal_kv_fragmentation.py
```

---

## Hardware & Privacy Guarantees

| Constraint | Specification | Status |
| :--- | :--- | :--- |
| **Network Boundary** | No telemetry or accounts. The app only connects to Hugging Face, for the search encoders and models you choose, and GitHub, for the library and a daily check for new versions (which can be turned off); source links open in your browser. Questions, notes and documents never leave the Mac | By design |
| **Peak Runtime Memory** | $\le 11.0\text{ GB}$ on 16 GB Apple Silicon M5 baseline | Target, not yet measured (the Q4 script simulates the KV cache with a 1.2 GB buffer and checks swap; it doesn't run llama.cpp) |
| **Disk Footprint** | Vital Articles library: ~1.5 GB (1.1 GB LanceDB SQ8 + 396 MB Tantivy). Full-Wikipedia budget: $\le 16.0\text{ GB}$ | Measured for Vital Articles; full-Wikipedia budget untested |
| **Lexical Index RSS** | $< 350\text{ MB}$ Tantivy resident memory | 47.83 MB peak RSS, measured on a 4,000-chunk synthetic index, not the real library |
| **Vector Recall** | $\ge 94\%$ MRR@10 retention at 256 dimensions | Measured: 99.1% (MRR@10 0.965 vs 0.974), nomic-embed on 20,000 Vital Articles passages with 300 model-written questions |

The scripts behind these rows are `src-tauri/examples/verify_q1_tantivy_rss.rs` and `tools/benchmark/`. Q1 measures real Tantivy on a synthetic index; Q3 (`matryoshka_recall`) measures the real embedder on the real library; Q4 is simulated; Q2 checks hardcoded figures for a Windows DirectML port and doesn't apply to the Mac app. `ann_recall` measures the vector index's recall on the real library.

---

## The library

Alpha builds (`npm run build:alpha`) ship the library inside the app. Other builds download it on first run from [this repo's releases](https://github.com/Aanuszkiewicz/Alexandria/releases/tag/library-vital-en-v1) and check its SHA-256. To host another, see [docs/publishing-a-library.md](docs/publishing-a-library.md).

**Licence:** the library is adapted from English Wikipedia and is released, vectors and index included, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). `attribution.tsv` credits each article: the revision used, and its history page, which lists the authors. The app's article view shows the same credit. The library is not affiliated with or endorsed by the Wikimedia Foundation.

---

## What's next

- **A ready-made app:** signed and notarized, so there's nothing to build.
- **Wikipedia Medium:** the introduction to every English article, plus the 10,000 most essential in full. Today's library, Wikipedia Small, has only the essential ones.

Wikipedia Large, every article in full, may follow if it can be made small enough to be practical.

---

## License

The code is released under the [MIT License](LICENSE). The Wikipedia library the app uses is a separate work under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (see [The library](#the-library) above).
