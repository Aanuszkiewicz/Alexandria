use std::path::{Path, PathBuf};
use std::sync::Mutex;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotebookRecord {
    pub id: String,
    pub title: String,
    pub content: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PinnedSourceRecord {
    pub id: String,
    pub title: String,
    pub pinned_at: String,
    #[serde(default)]
    pub notebook_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectNoteRecord {
    pub id: String,
    pub title: String,
    pub filename: String,
    pub content: String,
    pub updated_at: String,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub notebook_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatThreadRecord {
    pub id: String,
    pub notebook_id: String,
    pub title: String,
    pub messages_json: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChatSummary {
    pub id: String,
    pub notebook_id: String,
    pub title: String,
    pub updated_at: i64,
}

/// Current schema version (`PRAGMA user_version`).
pub const SCHEMA_VERSION: u32 = 3;

/// `(version, sql)` steps after the v1 baseline, applied in order. Append only; never edit a
/// step that has shipped.
const MIGRATIONS: &[(u32, &str)] = &[
    // The user's own sources (see `crate::sources`): the document, its passages, and a full-text index
    // whose rowid is the passage id.
    (2, "CREATE TABLE user_sources (
             id TEXT PRIMARY KEY,
             notebook_id TEXT NOT NULL,
             title TEXT NOT NULL,
             kind TEXT NOT NULL,
             sections_json TEXT NOT NULL,
             added_at INTEGER NOT NULL
         );
         CREATE INDEX user_sources_by_notebook ON user_sources(notebook_id);
         CREATE TABLE user_source_chunks (
             id INTEGER PRIMARY KEY AUTOINCREMENT,
             source_id TEXT NOT NULL,
             notebook_id TEXT NOT NULL,
             section TEXT NOT NULL,
             text TEXT NOT NULL,
             vector BLOB,
             vector_model TEXT
         );
         CREATE INDEX user_source_chunks_by_source ON user_source_chunks(source_id);
         CREATE INDEX user_source_chunks_by_notebook ON user_source_chunks(notebook_id);
         CREATE VIRTUAL TABLE user_source_fts USING fts5(title, section, text, tokenize = 'porter unicode61');"),
    // The note a source was copied from, so copying it again replaces that copy and nothing else.
    (3, "ALTER TABLE user_sources ADD COLUMN note_id TEXT;"),
];

/// v1 baseline. Idempotent, so it is safe on any pre-versioning database: creates missing
/// tables, adds columns older builds lacked, and scopes legacy global notes/pins to a notebook.
fn migrate_to_v1(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS notebooks (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             content TEXT NOT NULL,
             created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS pinned_sources (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             pinned_at TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS project_notes (
             id TEXT PRIMARY KEY,
             title TEXT NOT NULL,
             filename TEXT NOT NULL,
             content TEXT NOT NULL,
             updated_at TEXT NOT NULL,
             folder TEXT
         );
         CREATE TABLE IF NOT EXISTS chat_threads (
             id TEXT PRIMARY KEY,
             notebook_id TEXT NOT NULL,
             title TEXT NOT NULL,
             messages_json TEXT NOT NULL,
             created_at INTEGER NOT NULL,
             updated_at INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS settings (
             key TEXT PRIMARY KEY,
             value TEXT NOT NULL
         );",
    )
    .map_err(|e| format!("Failed initializing SQLite tables: {}", e))?;

    let has_column = |table: &str, column: &str| -> bool {
        conn.prepare(&format!("PRAGMA table_info({})", table))
            .and_then(|mut st| {
                let names: Vec<String> = st.query_map([], |r| r.get::<_, String>(1))?.filter_map(Result::ok).collect();
                Ok(names.iter().any(|n| n == column))
            })
            .unwrap_or(false)
    };
    for (table, column) in [("project_notes", "folder"), ("project_notes", "notebook_id"), ("pinned_sources", "notebook_id")] {
        if !has_column(table, column) {
            conn.execute_batch(&format!("ALTER TABLE {} ADD COLUMN {} TEXT;", table, column))
                .map_err(|e| format!("Failed adding {}.{}: {}", table, column, e))?;
        }
    }

    // Notes and pins used to be global. Assign any unscoped rows to the oldest notebook
    // (or `default_notebook` on a fresh install) so nothing disappears after upgrading.
    let owner: String = conn
        .query_row("SELECT id FROM notebooks ORDER BY created_at ASC LIMIT 1", [], |r| r.get(0))
        .unwrap_or_else(|_| "default_notebook".to_string());
    conn.execute("UPDATE project_notes SET notebook_id = ?1 WHERE notebook_id IS NULL;", params![owner])
        .map_err(|e| e.to_string())?;
    conn.execute("UPDATE pinned_sources SET notebook_id = ?1 WHERE notebook_id IS NULL;", params![owner])
        .map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA user_version = 1;").map_err(|e| e.to_string())?;
    Ok(())
}

pub struct AppStateStore {
    db_path: PathBuf,
    conn: Mutex<Option<Connection>>,
    /// Set when the database could not be opened or migrated; every operation then reports it
    /// instead of touching the file.
    init_error: Mutex<Option<String>>,
}

impl AppStateStore {
    pub fn new(db_path: PathBuf) -> Self {
        Self {
            db_path,
            conn: Mutex::new(None),
            init_error: Mutex::new(None),
        }
    }

    /// Open the database and bring its schema up to [`SCHEMA_VERSION`].
    ///
    /// The schema version lives in `PRAGMA user_version`. Version 0 is any database from before
    /// versioning (or a new file); it is brought to the v1 baseline with the same idempotent
    /// steps earlier builds ran. Each later step in [`MIGRATIONS`] runs in a transaction, after
    /// the file is backed up. A database from a newer app is refused and left untouched.
    pub fn init_schema(&self) -> Result<(), String> {
        let res = self.open_and_migrate();
        if let Ok(mut e) = self.init_error.lock() {
            *e = res.as_ref().err().cloned();
        }
        let conn = res?;
        let mut lock = self.conn.lock().map_err(|e| e.to_string())?;
        *lock = Some(conn);
        Ok(())
    }

    fn open_and_migrate(&self) -> Result<Connection, String> {
        if let Some(parent) = self.db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating sqlite parent dir: {}", e))?;
        }
        let conn = Connection::open(&self.db_path)
            .map_err(|e| format!("Failed opening SQLite database at {:?}: {}", self.db_path, e))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;",
        )
        .map_err(|e| format!("Failed configuring SQLite: {}", e))?;

        let version: u32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(|e| format!("Failed reading schema version: {}", e))?;
        if version > SCHEMA_VERSION {
            return Err(format!(
                "Your notebooks were saved by a newer version of Alexandria (database version {}, this app reads up to {}). Update Alexandria to open them.",
                version, SCHEMA_VERSION
            ));
        }
        if version == SCHEMA_VERSION {
            return Ok(conn);
        }

        let has_data: bool = conn
            .query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table'", [], |r| r.get::<_, i64>(0))
            .map(|n| n > 0)
            .unwrap_or(false);
        if has_data {
            self.backup(&conn, version)?;
        }
        if version < 1 {
            migrate_to_v1(&conn)?;
        }
        for (target, sql) in MIGRATIONS {
            if version < *target {
                conn.execute_batch(&format!("BEGIN; {} PRAGMA user_version = {}; COMMIT;", sql, target))
                    .map_err(|e| {
                        let _ = conn.execute_batch("ROLLBACK;");
                        format!("Updating your notebook database to version {} failed: {}", target, e)
                    })?;
            }
        }
        Ok(conn)
    }

    /// Copy the database (WAL included) to `app_state.v<version>.bak.sqlite` before migrating.
    fn backup(&self, conn: &Connection, version: u32) -> Result<(), String> {
        let dest = self.db_path.with_file_name(format!("app_state.v{}.bak.sqlite", version));
        if dest.exists() {
            return Ok(());
        }
        let dest_str = dest.to_str().ok_or("Backup path is not valid UTF-8")?;
        conn.execute("VACUUM INTO ?1", params![dest_str])
            .map_err(|e| format!("Backing up your notebooks before updating failed: {}", e))?;
        Ok(())
    }

    pub(crate) fn with_conn<F, R>(&self, f: F) -> Result<R, String>
    where
        F: FnOnce(&Connection) -> Result<R, rusqlite::Error>,
    {
        if let Some(err) = self.init_error.lock().ok().and_then(|e| e.clone()) {
            return Err(err);
        }
        let mut lock = self.conn.lock().map_err(|e| e.to_string())?;
        if lock.is_none() {
            let conn = Connection::open(&self.db_path)
                .map_err(|e| format!("Failed opening SQLite database: {}", e))?;
            *lock = Some(conn);
        }
        match lock.as_ref() {
            Some(conn) => f(conn).map_err(|e| format!("SQLite operation failed: {}", e)),
            None => Err("Notebook database is not open".into()),
        }
    }

    pub fn save_notebook(&self, record: &NotebookRecord) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO notebooks (id, title, content, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    content = excluded.content,
                    updated_at = excluded.updated_at;",
                params![
                    record.id,
                    record.title,
                    record.content,
                    record.created_at,
                    record.updated_at
                ],
            )?;
            Ok(())
        })
    }

    pub fn get_notebook(&self, id: &str) -> Result<Option<NotebookRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, title, content, created_at, updated_at FROM notebooks WHERE id = ?1",
            )?;
            let mut rows = stmt.query(params![id])?;

            if let Some(row) = rows.next()? {
                Ok(Some(NotebookRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    content: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                }))
            } else {
                Ok(None)
            }
        })
    }

    pub fn list_notebooks(&self) -> Result<Vec<NotebookRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT id, title, content, created_at, updated_at FROM notebooks ORDER BY updated_at DESC")?;
            let rows = stmt.query_map([], |row| {
                Ok(NotebookRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    content: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })?;

            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
    }

    pub fn delete_notebook(&self, id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM notebooks WHERE id = ?1;", params![id])?;
            conn.execute("DELETE FROM chat_threads WHERE notebook_id = ?1;", params![id])?;
            conn.execute("DELETE FROM project_notes WHERE notebook_id = ?1;", params![id])?;
            conn.execute("DELETE FROM pinned_sources WHERE notebook_id = ?1;", params![id])?;
            conn.execute("DELETE FROM user_source_fts WHERE rowid IN (SELECT id FROM user_source_chunks WHERE notebook_id = ?1);", params![id])?;
            conn.execute("DELETE FROM user_source_chunks WHERE notebook_id = ?1;", params![id])?;
            conn.execute("DELETE FROM user_sources WHERE notebook_id = ?1;", params![id])?;
            conn.execute("DELETE FROM settings WHERE key = ?1;", params![format!("evidence:{}", id)])?;
            Ok(())
        })
    }

    pub fn list_pinned_sources(&self, notebook_id: &str) -> Result<Vec<PinnedSourceRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, title, pinned_at, notebook_id FROM pinned_sources
                 WHERE notebook_id = ?1 ORDER BY pinned_at ASC",
            )?;
            let rows = stmt.query_map(params![notebook_id], |row| {
                Ok(PinnedSourceRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    pinned_at: row.get(2)?,
                    notebook_id: row.get(3).ok(),
                })
            })?;

            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
    }

    /// Pin an article to a notebook. Pinning the same title twice returns the existing pin.
    pub fn add_pinned_source(&self, notebook_id: &str, title: &str) -> Result<PinnedSourceRecord, String> {
        if let Some(existing) = self
            .list_pinned_sources(notebook_id)?
            .into_iter()
            .find(|p| p.title.eq_ignore_ascii_case(title))
        {
            return Ok(existing);
        }

        let now_nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let record = PinnedSourceRecord {
            id: format!("pin_{}", now_nanos),
            title: title.to_string(),
            pinned_at: format!("{}", now_nanos),
            notebook_id: Some(notebook_id.to_string()),
        };

        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO pinned_sources (id, title, pinned_at, notebook_id) VALUES (?1, ?2, ?3, ?4);",
                params![record.id, record.title, record.pinned_at, record.notebook_id],
            )?;
            Ok(())
        })?;

        Ok(record)
    }

    pub fn remove_pinned_source(&self, id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM pinned_sources WHERE id = ?1;", params![id])?;
            Ok(())
        })
    }

    pub fn list_project_notes(&self, notebook_id: &str) -> Result<Vec<ProjectNoteRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, title, filename, content, updated_at, folder, notebook_id FROM project_notes
                 WHERE notebook_id = ?1 ORDER BY rowid DESC",
            )?;
            let rows = stmt.query_map(params![notebook_id], |row| {
                Ok(ProjectNoteRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    filename: row.get(2)?,
                    content: row.get(3)?,
                    updated_at: row.get(4)?,
                    folder: row.get(5).ok(),
                    notebook_id: row.get(6).ok(),
                })
            })?;

            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
    }

    pub fn save_project_note(&self, note: &ProjectNoteRecord) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO project_notes (id, title, filename, content, updated_at, folder, notebook_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    filename = excluded.filename,
                    content = excluded.content,
                    updated_at = excluded.updated_at,
                    folder = excluded.folder,
                    notebook_id = COALESCE(excluded.notebook_id, project_notes.notebook_id);",
                params![note.id, note.title, note.filename, note.content, note.updated_at, note.folder, note.notebook_id],
            )?;
            Ok(())
        })
    }

    pub fn get_project_note(&self, id: &str) -> Result<Option<ProjectNoteRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, title, filename, content, updated_at, folder, notebook_id FROM project_notes WHERE id = ?1",
            )?;
            let mut rows = stmt.query(params![id])?;

            if let Some(row) = rows.next()? {
                Ok(Some(ProjectNoteRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    filename: row.get(2)?,
                    content: row.get(3)?,
                    updated_at: row.get(4)?,
                    folder: row.get(5).ok(),
                    notebook_id: row.get(6).ok(),
                }))
            } else {
                Ok(None)
            }
        })
    }

    pub fn list_chat_threads(&self, notebook_id: &str) -> Result<Vec<ChatThreadRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, notebook_id, title, messages_json, created_at, updated_at 
                 FROM chat_threads WHERE notebook_id = ?1 ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map(params![notebook_id], |row| {
                Ok(ChatThreadRecord {
                    id: row.get(0)?,
                    notebook_id: row.get(1)?,
                    title: row.get(2)?,
                    messages_json: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                })
            })?;

            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
    }

    /// Every chat in every notebook, newest first, without its messages: (id, notebook, title, updated).
    pub fn list_all_chats(&self) -> Result<Vec<ChatSummary>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, notebook_id, title, updated_at FROM chat_threads ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(ChatSummary { id: r.get(0)?, notebook_id: r.get(1)?, title: r.get(2)?, updated_at: r.get(3)? })
            })?;
            rows.collect()
        })
    }

    pub fn save_chat_thread(&self, thread: &ChatThreadRecord) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO chat_threads (id, notebook_id, title, messages_json, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    messages_json = excluded.messages_json,
                    updated_at = excluded.updated_at;",
                params![
                    thread.id,
                    thread.notebook_id,
                    thread.title,
                    thread.messages_json,
                    thread.created_at,
                    thread.updated_at
                ],
            )?;
            Ok(())
        })
    }

    pub fn delete_chat_thread(&self, id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM chat_threads WHERE id = ?1;", params![id])?;
            Ok(())
        })
    }

    pub fn delete_project_note(&self, id: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute("DELETE FROM project_notes WHERE id = ?1;", params![id])?;
            Ok(())
        })
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
            let mut rows = stmt.query(params![key])?;
            Ok(match rows.next()? {
                Some(row) => Some(row.get(0)?),
                None => None,
            })
        })
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value;",
                params![key, value],
            )?;
            Ok(())
        })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn legacy_database_is_backed_up_and_migrated() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("app_state.sqlite");
        {
            // A pre-versioning database: no folder/notebook_id columns, a global note.
            let c = Connection::open(&path).unwrap();
            c.execute_batch(
                "CREATE TABLE notebooks (id TEXT PRIMARY KEY, title TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                 CREATE TABLE project_notes (id TEXT PRIMARY KEY, title TEXT NOT NULL, filename TEXT NOT NULL, content TEXT NOT NULL, updated_at TEXT NOT NULL);
                 INSERT INTO notebooks VALUES ('nb_old', 'Old', '', 1, 1);
                 INSERT INTO project_notes VALUES ('n1', 'Kept', 'kept.md', 'body', '1');",
            )
            .unwrap();
        }
        let store = AppStateStore::new(path.clone());
        store.init_schema().unwrap();
        assert!(dir.path().join("app_state.v0.bak.sqlite").exists());
        let notes = store.list_project_notes("nb_old").unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].title, "Kept");
        let v: u32 = Connection::open(&path).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, SCHEMA_VERSION);
        // Re-opening a current database changes nothing and makes no new backup.
        AppStateStore::new(path).init_schema().unwrap();
    }

    #[test]
    fn database_from_newer_app_is_refused_untouched() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("app_state.sqlite");
        Connection::open(&path).unwrap().execute_batch("CREATE TABLE future (x); PRAGMA user_version = 99;").unwrap();
        let store = AppStateStore::new(path.clone());
        let err = store.init_schema().unwrap_err();
        assert!(err.contains("newer version"), "{}", err);
        assert!(store.list_notebooks().is_err());
        let v: u32 = Connection::open(&path).unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(v, 99);
    }

    #[test]
    fn test_sqlite_state_store() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("app_state.sqlite");
        let store = AppStateStore::new(db_path);
        store.init_schema().unwrap();

        let nb = NotebookRecord {
            id: "nb_1".to_string(),
            title: "Solid-State Chemistry".to_string(),
            content: "# Content\n\nSolid electrolytes [1].".to_string(),
            created_at: 1000,
            updated_at: 2000,
        };

        store.save_notebook(&nb).unwrap();
        let loaded = store.get_notebook("nb_1").unwrap();
        assert!(loaded.is_some());
        assert_eq!(loaded.unwrap().title, "Solid-State Chemistry");

        let pin = store.add_pinned_source("nb_1", "Fast ion conductor").unwrap();
        let dup = store.add_pinned_source("nb_1", "fast ion conductor").unwrap();
        assert_eq!(pin.id, dup.id, "pinning twice must not duplicate");
        let pins = store.list_pinned_sources("nb_1").unwrap();
        assert_eq!(pins.len(), 1);
        assert_eq!(pins[0].title, "Fast ion conductor");
        assert!(store.list_pinned_sources("nb_other").unwrap().is_empty());

        store.remove_pinned_source(&pin.id).unwrap();
        let pins_after = store.list_pinned_sources("nb_1").unwrap();
        assert_eq!(pins_after.len(), 0);
    }

    #[test]
    fn test_notes_are_scoped_and_cascade_on_notebook_delete() {
        let dir = tempdir().unwrap();
        let store = AppStateStore::new(dir.path().join("app_state.sqlite"));
        store.init_schema().unwrap();

        let note = ProjectNoteRecord {
            id: "n1".into(),
            title: "Draft".into(),
            filename: "Draft.md".into(),
            content: "hello".into(),
            updated_at: "2026-11-27T00:00:00Z".into(),
            folder: None,
            notebook_id: Some("nb_a".into()),
        };
        store.save_project_note(&note).unwrap();
        assert_eq!(store.list_project_notes("nb_a").unwrap().len(), 1);
        assert!(store.list_project_notes("nb_b").unwrap().is_empty());

        store.set_setting("evidence:nb_a", "{}").unwrap();
        store.delete_notebook("nb_a").unwrap();
        assert!(store.list_project_notes("nb_a").unwrap().is_empty());
        assert!(store.get_setting("evidence:nb_a").unwrap().is_none());
    }

    #[test]
    fn test_settings_roundtrip() {
        let dir = tempdir().unwrap();
        let store = AppStateStore::new(dir.path().join("app_state.sqlite"));
        store.init_schema().unwrap();
        assert!(store.get_setting("k").unwrap().is_none());
        store.set_setting("k", "v1").unwrap();
        store.set_setting("k", "v2").unwrap();
        assert_eq!(store.get_setting("k").unwrap().as_deref(), Some("v2"));
    }
}
