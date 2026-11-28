---
id: sqlite-app-state-schema
title: "SQLite Application State & Local Notebook Persistence Schema"
aliases: ["SQLite Schema", "App State Store", "Notebook State DB"]
tags: [storage, sqlite, state, persistence, rust]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[stratified-corpus-storage]]"
  - "[[tiptap-editor-and-citation-chips]]"
  - "[[tri-pane-notebooklm-ui]]"
affected_components:
  - "src-tauri/src/storage/state.rs"
  - "src-tauri/src/lib.rs"
  - "src/services/tauri.ts"
  - "src/App.tsx"
summary: >-
  Architectural specification and table schemas for `app_state.sqlite`, managing
  user notebooks, TipTap canvas states, pinned Wikipedia references, and custom project notes.
---

# SQLite Application State & Local Notebook Schema

The **Alexandria Research Engine** maintains distinct storage layers:
1. `data/corpus.lance`: Read-heavy, immutable Stratified vector database.
2. `data/tantivy_index`: Read-heavy, inverted BM25 lexical index.
3. `data/app_state.sqlite`: Read/write embedded SQLite store managing user work products, active research notebooks, project notes, and scoped sources.

## Database File Path

- **Path:** `data/app_state.sqlite` (relative to app bundle root or user app data directory).
- **Engine:** `rusqlite` bundled with SQLite 3.x, compiled natively into the Tauri backend binary without external dynamic library dependencies.

## Table Specifications

### 1. `notebooks`
Stores full TipTap canvas documents, serialized markdown, and modification timestamps.

```sql
CREATE TABLE IF NOT EXISTS notebooks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
```

| Column | Type | Description |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | Unique notebook identifier (e.g. `default_notebook` or UUID). |
| `title` | `TEXT` | Human-readable notebook title shown in application header. |
| `content` | `TEXT` | Raw Markdown / serialized TipTap document containing `[1]` chips and `[[WikiLinks]]`. |
| `created_at` | `INTEGER` | Unix epoch milliseconds of document creation. |
| `updated_at` | `INTEGER` | Unix epoch milliseconds of most recent debounced auto-save. |

### 2. `pinned_sources`
Stores Wikipedia articles pinned in Panel 1 to inject artificial retrieval boosting ($+0.05$ RRF score bias) during hybrid search.

```sql
CREATE TABLE IF NOT EXISTS pinned_sources (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    pinned_at TEXT NOT NULL,
    notebook_id TEXT            -- added 2026-11-27
);
```

| Column | Type | Description |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | Monotonic identifier `pin_<nanoseconds>`. |
| `title` | `TEXT` | Exact Wikipedia article title (e.g. `Solid-state battery`). |
| `pinned_at` | `TEXT` | ISO 8601 or epoch timestamp when pinned. |
| `notebook_id` | `TEXT` | Owning notebook. Pins are per notebook; pinning the same title twice in one notebook returns the existing row. |

### 3. `project_notes`
Stores custom user notes imported via drag-and-drop or created inside the project, organized by custom folders.

```sql
CREATE TABLE IF NOT EXISTS project_notes (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    content TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    folder TEXT,
    notebook_id TEXT            -- added 2026-11-27
);
```

| Column | Type | Description |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | Note ID (UUID or monotonic string). |
| `title` | `TEXT` | Document title. |
| `filename` | `TEXT` | Target filename. |
| `content` | `TEXT` | Markdown text content. |
| `updated_at` | `TEXT` | ISO 8601 modification timestamp. |
| `folder` | `TEXT` | Optional folder name (`NULL`/`General` = top level). |
| `notebook_id` | `TEXT` | Owning notebook. Listed in creation order (`ORDER BY rowid DESC`) so editing a note doesn't reorder the sidebar; manual order is kept per notebook in `localStorage`. |

### 4. `chat_threads`
Persists multiple independent research chat threads per notebook, supporting instant switching and permanent clearing/deletion.

```sql
CREATE TABLE IF NOT EXISTS chat_threads (
    id TEXT PRIMARY KEY,
    notebook_id TEXT NOT NULL,
    title TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
```

| Column | Type | Description |
| :--- | :--- | :--- |
| `id` | `TEXT PRIMARY KEY` | Thread identifier (e.g. `thread_<timestamp>`). |
| `notebook_id` | `TEXT NOT NULL` | Owning notebook ID. |
| `title` | `TEXT NOT NULL` | Thread display title (first 32 chars of query or numbered). |
| `messages_json` | `TEXT NOT NULL` | JSON-serialized array of `ChatMessage` objects. |
| `created_at` | `INTEGER NOT NULL` | Epoch milliseconds when created. |
| `updated_at` | `INTEGER NOT NULL` | Epoch milliseconds when updated. |

### 5. `settings`
Key/value store for app-level state.

```sql
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
```

| Key | Value |
| :--- | :--- |
| `active_model_id` | Catalog id of the selected model ([[model-catalog]]) |
| `evidence:<notebook_id>` | JSON map `{ index: CitationEvidence }`, the notebook's citation registry. `[n]` chips in notes resolve against it, so citations survive restarts. |

### Migration (2026-11-27)

Notes and pins were global; chats were already per notebook. On startup, `init_schema` adds the `notebook_id` columns and assigns every unscoped row to the **oldest** notebook (or `default_notebook` on a fresh install), so nothing disappears after upgrading. `delete_notebook` now also deletes that notebook's notes, pins and `evidence:<id>` setting.

## Concurrency & Thread-Safety Pattern

In Rust, `AppStateStore` utilizes a `Mutex<Option<Connection>>` handle accessed as a global `OnceLock` singleton (`get_state_store()`). The database is configured with:
- **WAL Mode (`PRAGMA journal_mode = WAL;`):** Prevents reader/writer lock starvation during rapid autosaves.
- **Busy Timeout (`PRAGMA busy_timeout = 5000;`):** Gracefully waits up to 5 seconds during lock contention rather than throwing immediate database locked errors.
- **Normal Synchronous (`PRAGMA synchronous = NORMAL;`):** Reduces filesystem I/O wait times without compromising ACID guarantees in WAL mode.

### Directory Resolution & Watch Isolation (`resolve_data_dir`)

During Tauri dev mode (`npm run tauri dev`), the Tauri CLI file-watcher monitors all files within `src-tauri/`. If SQLite database files (`app_state.sqlite`, `-journal`, `-wal`) are written into `src-tauri/`, the file watcher triggers an immediate dev rebuild, closing the running window.

To prevent this:
- The centralized helper `storage::resolve_data_dir()` resolves `data/` at the workspace root (`../data` when running inside `src-tauri`, or `./data` from root).
- `app_state.sqlite`, `corpus.lance`, and `tantivy_index` are strictly located outside of `src-tauri/`.
- Runtime writes to SQLite never trip the dev watcher, ensuring zero crash/restart loops.
