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

pub struct AppStateStore {
    db_path: PathBuf,
    conn: Mutex<Option<Connection>>,
}

impl AppStateStore {
    pub fn new(db_path: PathBuf) -> Self {
        Self {
            db_path,
            conn: Mutex::new(None),
        }
    }

    /// Initialize SQLite database and tables for local notebooks, notes, and citations.
    pub fn init_schema(&self) -> Result<(), String> {
        if let Some(parent) = self.db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating sqlite parent dir: {}", e))?;
        }

        let conn = Connection::open(&self.db_path)
            .map_err(|e| format!("Failed opening SQLite database at {:?}: {}", self.db_path, e))?;

        // Configure WAL journaling mode and busy timeout for safe concurrent access
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS notebooks (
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
        .map_err(|e| format!("Failed initializing SQLite tables and pragma settings: {}", e))?;

        // Additive column migrations (errors mean the column already exists)
        let _ = conn.execute("ALTER TABLE project_notes ADD COLUMN folder TEXT;", []);
        let _ = conn.execute("ALTER TABLE project_notes ADD COLUMN notebook_id TEXT;", []);
        let _ = conn.execute("ALTER TABLE pinned_sources ADD COLUMN notebook_id TEXT;", []);

        // Notes and pins used to be global. Assign any unscoped rows to the oldest notebook
        // (or `default_notebook` on a fresh install) so nothing disappears after upgrading.
        let owner: String = conn
            .query_row("SELECT id FROM notebooks ORDER BY created_at ASC LIMIT 1", [], |r| r.get(0))
            .unwrap_or_else(|_| "default_notebook".to_string());
        let _ = conn.execute("UPDATE project_notes SET notebook_id = ?1 WHERE notebook_id IS NULL;", params![owner]);
        let _ = conn.execute("UPDATE pinned_sources SET notebook_id = ?1 WHERE notebook_id IS NULL;", params![owner]);

        let mut lock = self.conn.lock().map_err(|e| e.to_string())?;
        *lock = Some(conn);

        Ok(())
    }

    fn with_conn<F, R>(&self, f: F) -> Result<R, String>
    where
        F: FnOnce(&Connection) -> Result<R, rusqlite::Error>,
    {
        let mut lock = self.conn.lock().map_err(|e| e.to_string())?;
        if lock.is_none() {
            let conn = Connection::open(&self.db_path)
                .map_err(|e| format!("Failed opening SQLite database: {}", e))?;
            *lock = Some(conn);
        }

        let conn = lock.as_ref().unwrap();
        f(conn).map_err(|e| format!("SQLite operation failed: {}", e))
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
