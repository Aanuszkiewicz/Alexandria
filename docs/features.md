# Features

The full list, including how things work underneath. For the short version, see the [README](../README.md#features).

- **Notebooks, like NotebookLM, but offline.** Each notebook has its own sources, notes and chats.
  - **Sources:** add your own documents (`.pdf`, `.md`, `.txt`), or turn a note into a source. Library answers search them together with Wikipedia and cite them the same way. Pin library articles too, and choose whether answers search everything or **only the listed sources**.
  - **Notes:** TipTap editor with Markdown storage, folders, inline rename, and `.md`/`.txt` import by drag-and-drop. Select text to **Cite** (inserts a `[n]` chip linked to the exact passage) or **Verify** (shows the closest passages).
  - **Links:** write `[[Title]]` to link to another note, one of your sources or a library article.
  - **Chat:** streamed answers with `[n]` citations (hover to read the passage), a collapsible reasoning view for thinking models, **Stop** / **Regenerate**, *Add to note* and *New note*. Ask it to "create a note on…" and the answer is saved as a new note, citations included. A ring by the model picker shows how full the model's context window is, and an answer says when older messages or part of an attachment were left out to keep it quick. To search all of a long document, add it as a source. Drag notes or sources into the chat to use them as context. Switch each question between **Library** (cited) and **Model** (no library).
  - **Answers that check themselves:** after a Library answer, the model reads each cited sentence back against the passages it cites, and corrects a sentence when it can find a version they support. The old words are struck through as the new ones appear; hover over a correction to see the original, its source, or to undo it. What it can't correct is underlined as uncertain. Every answer ends with its status:
    - **Green:** the cited sentences match their sources.
    - **Blue:** something was corrected.
    - **Amber:** something is uncertain.
    - **Gray:** not checked. That covers answers from the model's own knowledge or from an attachment, and answers that mostly cite nothing.

    "Matches" means the source says it, not that the source is right, and a subtle mistake can slip through. Table rows aren't checked. It works with Qwen3.5 9B so far, always lets a new question go first, and can be turned off in **Settings → System**.
  - **Many chats at once:** answers keep being written while you move between chats and notebooks. ⌘K finds any chat in any notebook, ⌘N starts one, ⌘⇧[ and ⌘⇧] step through them. Each chat keeps its unsent text and its place.
- **Choose your library** under **Settings → Library**. Each lives in its own folder, `libraries/<id>/`, in the data location below.
- **Light and dark mode**, with a tooltip-first, low-text interface. Make everything larger or smaller with ⌘+ and ⌘−, or in **Settings → System**.
- **Hybrid retrieval:** BM25 keyword search (title, section and text weighed together, English word stems) and vectors (nomic-embed-text-v1.5, 256-dim, IVF-SQ index), both in LanceDB, fused with Reciprocal Rank Fusion and reranked by an ms-marco MiniLM-L6 cross-encoder. Both encoders run on-device through ONNX Runtime; they're a one-time ~640 MB download from **Models → Search by meaning**. Without them, search is keyword-only.
- **Local models (llama.cpp):** pick from a current catalog. Qwen3.5 9B is the default on 16 GB Macs; Qwen3.5 4B and Qwen3.8 27B cover smaller and larger machines, alongside Gemma 4, DeepSeek R1 0528 (Qwen3 8B), Granite 4.1 and gpt-oss 20B. The picker shows which models fit your RAM; switching applies to every chat, old and new, and an answer being written starts over on the new model. The catalog lives in `src-tauri/src/models.rs`.
- **Local SQLite state** (`app_state.sqlite`) with debounced auto-save.
- **Nothing left running:** the model server is tied to the app by a pipe that the system closes however the app ends (quit, crash or force quit), and stops when it does.
- **Checked downloads:** every model is pinned to an exact version and compared with its published SHA-256 before it's used.
- **Problem reports:** **Settings → System** builds a report you can read, copy and post yourself. It leaves out questions, notes and documents, and the app never sends it.
- **Data location:** the installed app keeps everything in `~/Library/Application Support/com.alexandria.app`. Debug builds use the repo's `data/`. Override either with `ALEXANDRIA_DATA_DIR`.
