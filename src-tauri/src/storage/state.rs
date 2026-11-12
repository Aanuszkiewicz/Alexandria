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
             );",
        )
        .map_err(|e| format!("Failed initializing SQLite tables and pragma settings: {}", e))?;

        // Safely ensure folder column exists on project_notes if migrated from older version
        let _ = conn.execute("ALTER TABLE project_notes ADD COLUMN folder TEXT;", []);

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
            Ok(())
        })
    }

    pub fn list_pinned_sources(&self) -> Result<Vec<PinnedSourceRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT id, title, pinned_at FROM pinned_sources ORDER BY pinned_at ASC")?;
            let rows = stmt.query_map([], |row| {
                Ok(PinnedSourceRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    pinned_at: row.get(2)?,
                })
            })?;

            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
    }

    pub fn add_pinned_source(&self, title: &str) -> Result<PinnedSourceRecord, String> {
        let now_nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let record = PinnedSourceRecord {
            id: format!("pin_{}", now_nanos),
            title: title.to_string(),
            pinned_at: format!("{}", now_nanos),
        };

        self.with_conn(|conn| {
            conn.execute(
                "INSERT INTO pinned_sources (id, title, pinned_at) VALUES (?1, ?2, ?3);",
                params![record.id, record.title, record.pinned_at],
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

    pub fn list_project_notes(&self) -> Result<Vec<ProjectNoteRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare("SELECT id, title, filename, content, updated_at, folder FROM project_notes ORDER BY updated_at DESC")?;
            let rows = stmt.query_map([], |row| {
                Ok(ProjectNoteRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    filename: row.get(2)?,
                    content: row.get(3)?,
                    updated_at: row.get(4)?,
                    folder: row.get(5).ok(),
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
                "INSERT INTO project_notes (id, title, filename, content, updated_at, folder)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    filename = excluded.filename,
                    content = excluded.content,
                    updated_at = excluded.updated_at,
                    folder = excluded.folder;",
                params![note.id, note.title, note.filename, note.content, note.updated_at, note.folder],
            )?;
            Ok(())
        })
    }

    pub fn get_project_note(&self, id: &str) -> Result<Option<ProjectNoteRecord>, String> {
        self.with_conn(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, title, filename, content, updated_at, folder FROM project_notes WHERE id = ?1",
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

        let pin = store.add_pinned_source("Fast ion conductor").unwrap();
        let pins = store.list_pinned_sources().unwrap();
        assert_eq!(pins.len(), 1);
        assert_eq!(pins[0].title, "Fast ion conductor");

        store.remove_pinned_source(&pin.id).unwrap();
        let pins_after = store.list_pinned_sources().unwrap();
        assert_eq!(pins_after.len(), 0);
    }
}
