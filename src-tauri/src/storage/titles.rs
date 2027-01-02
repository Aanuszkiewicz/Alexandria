//! Article titles of a library: looked up exactly, or completed while typing.
//!
//! `titles.sqlite` sits beside `corpus.lance` and is built from it, because LanceDB's keyword
//! search matches whole words only and a half-typed one has to find something.
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

pub const TITLES_FILE: &str = "titles.sqlite";

pub struct Titles {
    conn: Mutex<Connection>,
}

/// Lowercase words without punctuation ("Newton's" is "newton" and "s").
pub fn plain_words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect()
}

fn failed(e: rusqlite::Error) -> String {
    format!("Title index: {}", e)
}

impl Titles {
    /// The index in `dir`, if there is one and it was built from a library of `passages` passages.
    pub fn open(dir: &Path, passages: u64) -> Option<Self> {
        let conn = Connection::open_with_flags(dir.join(TITLES_FILE), OpenFlags::SQLITE_OPEN_READ_ONLY).ok()?;
        let built: i64 = conn.query_row("SELECT passages FROM built", [], |r| r.get(0)).ok()?;
        (built as u64 == passages).then(|| Self { conn: Mutex::new(conn) })
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// The article with exactly this title (ignoring case, but preferring the same case).
    pub fn article_id(&self, title: &str) -> Result<Option<u32>, String> {
        self.conn()
            .query_row("SELECT id FROM articles WHERE title = ?1 COLLATE NOCASE ORDER BY title = ?1 DESC LIMIT 1", params![title], |r| r.get(0))
            .optional()
            .map_err(failed)
    }

    /// Articles whose whole title, of two words or more, stands in `question`; longest title first.
    /// Keyword search skips words like "the", "who" and "a", which some titles turn on.
    pub fn named_in(&self, question: &str) -> Result<Vec<u32>, String> {
        const LONGEST: usize = 8;
        let words = plain_words(question);
        let conn = self.conn();
        let mut find = conn.prepare_cached("SELECT id FROM articles WHERE words = ?1 ORDER BY seq").map_err(failed)?;
        let mut found = Vec::new();
        for len in (2..=LONGEST.min(words.len())).rev() {
            for run in words.windows(len) {
                for id in find.query_map(params![run.join(" ")], |r| r.get(0)).map_err(failed)? {
                    found.push(id.map_err(failed)?);
                }
            }
        }
        let mut seen = std::collections::HashSet::new();
        found.retain(|id| seen.insert(*id));
        Ok(found)
    }

    /// Titles matching `query`: its words, the last of which may be unfinished. An empty query
    /// lists titles in library order. Used for pin autocomplete and the library view.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<String>, String> {
        let conn = self.conn();
        let words = plain_words(query);
        let typed = words.join(" ");
        let quoted = words.iter().map(|w| format!("\"{}\"", w)).collect::<Vec<_>>().join(" ");
        let mut titles: Vec<String> = Vec::new();
        let mut add = |sql: &str, args: &[&dyn rusqlite::ToSql]| -> Result<(), String> {
            let mut st = conn.prepare_cached(sql).map_err(failed)?;
            let found = st.query_map(args, |r| r.get::<_, String>(0)).map_err(failed)?;
            for t in found {
                titles.push(t.map_err(failed)?);
            }
            Ok(())
        };
        if words.is_empty() {
            add("SELECT title FROM articles ORDER BY seq LIMIT 200", &[])?;
        } else {
            // Each list is capped, so the titles most likely meant get one of their own.
            add("SELECT title FROM articles WHERE words >= ?1 AND words < ?1 || char(1114111) ORDER BY words LIMIT 300", &[&typed])?;
            add("SELECT title FROM title_words WHERE title_words MATCH ?1 ORDER BY rank LIMIT 300", &[&quoted])?;
            add("SELECT title FROM title_words WHERE title_words MATCH ?1 LIMIT 300", &[&format!("{}*", quoted)])?;
        }
        // The title typed, then titles that start with it, then the rest; shorter first.
        titles.sort_by_cached_key(|t| {
            let w = plain_words(t).join(" ");
            (w != typed, !w.starts_with(&typed), if typed.is_empty() { 0 } else { w.len() }, w, t.clone())
        });
        titles.dedup_by(|a, b| a.eq_ignore_ascii_case(b));
        titles.truncate(limit);
        Ok(titles)
    }
}

/// Writes a new index, which replaces the old one only when [`finish`](Self::finish)ed.
pub struct TitlesBuilder {
    conn: Connection,
    /// Where it's written, and where it goes. `None`: kept in memory.
    files: Option<(PathBuf, PathBuf)>,
    last: Option<u32>,
}

impl TitlesBuilder {
    pub fn new(dir: &Path) -> Result<Self, String> {
        let tmp = dir.join(format!("{}.{}.tmp", TITLES_FILE, std::process::id()));
        let _ = std::fs::remove_file(&tmp);
        Self::start(Connection::open(&tmp).map_err(failed)?, Some((tmp, dir.join(TITLES_FILE))))
    }

    /// For when the library's folder can't be written to.
    pub fn in_memory() -> Result<Self, String> {
        Self::start(Connection::open_in_memory().map_err(failed)?, None)
    }

    fn start(conn: Connection, files: Option<(PathBuf, PathBuf)>) -> Result<Self, String> {
        conn.execute_batch(
            "PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;
             CREATE TABLE built (passages INTEGER NOT NULL);
             CREATE TABLE articles (seq INTEGER PRIMARY KEY, id INTEGER NOT NULL UNIQUE, title TEXT NOT NULL, words TEXT NOT NULL);
             CREATE VIRTUAL TABLE title_words USING fts5(title, content='articles', content_rowid='seq', tokenize='unicode61');
             BEGIN;",
        )
        .map_err(failed)?;
        Ok(Self { conn, files, last: None })
    }

    /// Once per passage is fine: an article is stored once.
    pub fn add(&mut self, article_id: u32, title: &str) -> Result<(), String> {
        if self.last.replace(article_id) == Some(article_id) {
            return Ok(());
        }
        self.conn
            .prepare_cached("INSERT OR IGNORE INTO articles (id, title, words) VALUES (?1, ?2, ?3)")
            .and_then(|mut s| s.execute(params![article_id, title, plain_words(title).join(" ")]))
            .map(drop)
            .map_err(failed)
    }

    pub fn finish(self, passages: u64) -> Result<Titles, String> {
        self.conn.execute("INSERT INTO built VALUES (?1)", params![passages as i64]).map_err(failed)?;
        self.conn
            .execute_batch(
                "CREATE INDEX by_title ON articles (title COLLATE NOCASE);
                 CREATE INDEX by_words ON articles (words);
                 INSERT INTO title_words (title_words) VALUES ('rebuild');
                 COMMIT;",
            )
            .map_err(failed)?;
        let Some((tmp, target)) = self.files else { return Ok(Titles { conn: Mutex::new(self.conn) }) };
        self.conn.close().map_err(|(_, e)| failed(e))?;
        std::fs::rename(&tmp, &target).map_err(|e| format!("Title index: {}", e))?;
        target.parent().and_then(|dir| Titles::open(dir, passages)).ok_or_else(|| "Title index: it can't be read back.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titled(titles: &[&str]) -> (tempfile::TempDir, Titles) {
        let dir = tempfile::tempdir().unwrap();
        let mut b = TitlesBuilder::new(dir.path()).unwrap();
        for (i, t) in titles.iter().enumerate() {
            b.add(i as u32, t).unwrap();
            b.add(i as u32, t).unwrap();
        }
        b.finish(7).unwrap();
        let t = Titles::open(dir.path(), 7).unwrap();
        (dir, t)
    }

    #[test]
    fn title_search_finds_the_exact_title_and_ignores_punctuation() {
        let (_d, s) = titled(&["Artificial intelligence", "Artery", "Islamic art", "Newton's laws of motion", "Spider-Man", "Art", "Constitution of the United States"]);
        assert_eq!(s.search("art", 3).unwrap(), ["Art", "Artery", "Artificial intelligence"]);
        assert!(s.search("art", 9).unwrap().contains(&"Islamic art".to_string()));
        assert_eq!(s.search("newton's l", 5).unwrap(), ["Newton's laws of motion"]);
        assert_eq!(s.search("Spider-Man", 5).unwrap(), ["Spider-Man"]);
        assert_eq!(s.search("constitution of the uni", 5).unwrap(), ["Constitution of the United States"]);
        assert_eq!(s.search("united const", 5).unwrap(), ["Constitution of the United States"]);
        assert_eq!(s.search("", 10).unwrap().len(), 7);
        for q in ["zzz", "\"", "art AND (", "NOT"] {
            assert!(s.search(q, 10).unwrap().is_empty() || q == "\"", "{}", q);
        }
        assert_eq!(s.article_id("newton's laws of motion").unwrap(), Some(3));
        assert_eq!(s.article_id("Newton").unwrap(), None);
    }

    #[test]
    fn titles_that_differ_in_case_stay_apart() {
        let (_d, s) = titled(&["AIDS", "Aids"]);
        assert_eq!((s.article_id("Aids").unwrap(), s.article_id("AIDS").unwrap()), (Some(1), Some(0)));
        assert!(s.article_id("aids").unwrap().is_some());
    }

    #[test]
    fn finds_titles_named_in_a_question() {
        let (_d, s) = titled(&["A", "The Who", "Vitamin A", "Vitamin", "History of art", "Art"]);
        assert_eq!(s.named_in("Who are The Who?").unwrap(), [1]);
        assert_eq!(s.named_in("vitamin A deficiency").unwrap(), [2]);
        assert_eq!(s.named_in("the history of art").unwrap(), [4]);
        // Single words are left to keyword search: "a" is in most questions.
        assert!(s.named_in("what is a vitamin").unwrap().is_empty());
        assert!(s.named_in("").unwrap().is_empty());
    }

    #[test]
    fn titles_work_from_memory() {
        let mut b = TitlesBuilder::in_memory().unwrap();
        b.add(4, "Art").unwrap();
        assert_eq!(b.finish(1).unwrap().article_id("art").unwrap(), Some(4));
    }

    #[test]
    fn an_index_of_another_library_is_not_used() {
        let (d, _t) = titled(&["Art"]);
        assert!(Titles::open(d.path(), 8).is_none());
        assert!(Titles::open(&d.path().join("nowhere"), 7).is_none());
    }
}
