//! The user's own sources: documents (.md, .txt, .pdf) added to a notebook and searched together
//! with the library.
//!
//! A source is searchable by keyword as soon as it's added. Its passages are then embedded in the
//! background ([`start_indexing`]), which adds search by meaning. Indexing yields to searches, and
//! picks up where it left off after a restart. Everything is in `app_state.sqlite`.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use rusqlite::params;
use serde::{Deserialize, Serialize};

use crate::retrieval::{encoders, rrf};
use crate::storage::state::AppStateStore;
use crate::GroundedChunkResult;

/// Passage ids of own sources start here, far above any library's (`article_id * 10_000 + n`) and
/// still exact as a JavaScript number.
const ID_BASE: u64 = 1 << 50;
/// Passage size and overlap, in words. Fits the embedder's 512-token window.
const WINDOW_WORDS: usize = 220;
const OVERLAP_WORDS: usize = 40;
const MAX_BYTES: usize = 100_000_000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Section {
    pub section: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UserSource {
    pub id: String,
    pub title: String,
    /// "pdf" | "text"
    pub kind: String,
    pub added_at: i64,
    pub passages: u32,
    /// Passages embedded so far; search by meaning covers these.
    pub embedded: u32,
}

// ---------------------------------------------------------------------------------------------
// Reading documents
// ---------------------------------------------------------------------------------------------

/// Split a file into titled sections: Markdown by heading, PDF by page.
fn read_document(filename: &str, bytes: &[u8]) -> Result<(&'static str, Vec<Section>), String> {
    if bytes.len() > MAX_BYTES {
        return Err(format!("{} is too large (the limit is {} MB).", filename, MAX_BYTES / 1_000_000));
    }
    let ext = filename.rsplit('.').next().unwrap_or("").to_lowercase();
    let (kind, sections) = if ext == "pdf" || bytes.starts_with(b"%PDF-") {
        ("pdf", pdf_pages(bytes).ok_or_else(|| format!("{} couldn't be opened. It may be damaged or password-protected.", filename))?)
    } else {
        let text = String::from_utf8_lossy(bytes).replace("\r\n", "\n").replace('\0', "");
        let text = text.trim_start_matches('\u{feff}');
        ("text", if ext == "txt" { vec![Section { section: String::new(), text: text.into() }] } else { markdown_sections(text) })
    };
    let sections: Vec<Section> = sections.into_iter().filter(|s| !s.text.trim().is_empty()).collect();
    if sections.is_empty() {
        return Err(if kind == "pdf" {
            format!("{} has no readable text. Scanned PDFs need text recognition (OCR) first.", filename)
        } else {
            format!("{} is empty.", filename)
        });
    }
    Ok((kind, sections))
}

#[cfg(target_os = "macos")]
fn pdf_pages(bytes: &[u8]) -> Option<Vec<Section>> {
    use objc2::{rc::autoreleasepool, AnyThread};
    use objc2_foundation::NSData;
    use objc2_pdf_kit::PDFDocument;
    autoreleasepool(|_| {
        let data = NSData::with_bytes(bytes);
        // SAFETY: plain PDFKit calls on a document only this thread can see.
        unsafe {
            let doc = PDFDocument::initWithData(PDFDocument::alloc(), &data)?;
            if doc.isLocked() {
                return None;
            }
            Some(
                (0..doc.pageCount())
                    .filter_map(|i| {
                        let text = doc.pageAtIndex(i)?.string()?.to_string();
                        Some(Section { section: format!("Page {}", i + 1), text })
                    })
                    .collect(),
            )
        }
    })
}

#[cfg(not(target_os = "macos"))]
fn pdf_pages(_: &[u8]) -> Option<Vec<Section>> {
    None
}

fn markdown_sections(text: &str) -> Vec<Section> {
    let mut out: Vec<Section> = vec![Section { section: String::new(), text: String::new() }];
    let mut path: Vec<(usize, String)> = Vec::new();
    let mut in_code = false;
    for line in text.split_inclusive('\n') {
        let t = line.trim();
        if t.starts_with("```") {
            in_code = !in_code;
        }
        let level = t.chars().take_while(|c| *c == '#').count();
        if !in_code && (1..=6).contains(&level) && t[level..].starts_with(' ') {
            path.retain(|(l, _)| *l < level);
            path.push((level, t[level..].trim().trim_end_matches('#').trim().to_string()));
            let section = path.iter().map(|(_, h)| h.as_str()).collect::<Vec<_>>().join(" > ");
            out.push(Section { section, text: String::new() });
        } else if let Some(last) = out.last_mut() {
            last.text.push_str(line);
        }
    }
    out
}

/// Overlapping windows of `text`, as slices so formatting and line breaks survive.
fn windows(text: &str) -> Vec<&str> {
    // Word positions. Very long runs without spaces (Chinese, Japanese, tables) are cut so a
    // passage always fits the embedder.
    let mut words: Vec<(usize, usize)> = Vec::new();
    for w in text.split_whitespace() {
        let start = w.as_ptr() as usize - text.as_ptr() as usize;
        let (mut s, end) = (start, start + w.len());
        while end - s > 40 {
            let mut cut = s + 40;
            while !text.is_char_boundary(cut) {
                cut -= 1;
            }
            // Counts as several words: about one per 6 bytes, like English.
            words.extend(std::iter::repeat((s, cut)).take(6));
            s = cut;
        }
        words.push((s, end));
    }
    let mut out = Vec::new();
    let mut i = 0;
    while i < words.len() {
        let j = (i + WINDOW_WORDS).min(words.len());
        out.push(&text[words[i].0..words[j - 1].1]);
        if j == words.len() {
            break;
        }
        i = j - OVERLAP_WORDS;
    }
    out
}

// ---------------------------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------------------------

/// Add a document to a notebook. A copy of a note (`note_id`) takes the place of that note's last
/// copy. A title already in use gets a number.
pub fn add(store: &AppStateStore, notebook_id: &str, filename: &str, bytes: &[u8], note_id: Option<&str>) -> Result<UserSource, String> {
    use rusqlite::OptionalExtension;
    let (kind, sections) = read_document(filename, bytes)?;
    let stem = filename.rsplit_once('.').map(|(s, _)| s).filter(|s| !s.is_empty()).unwrap_or(filename).trim();
    let old: Option<String> = match note_id {
        Some(note) => store.with_conn(|c| {
            c.query_row("SELECT id FROM user_sources WHERE notebook_id = ?1 AND note_id = ?2", params![notebook_id, note], |r| r.get(0)).optional()
        })?,
        None => None,
    };
    let existing = list(store, notebook_id)?;
    let taken = |t: &str| existing.iter().any(|s| Some(&s.id) != old.as_ref() && s.title.eq_ignore_ascii_case(t));
    let mut title = stem.to_string();
    let mut n = 2;
    while taken(&title) {
        title = format!("{} ({})", stem, n);
        n += 1;
    }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let id = format!("src_{}", now.as_nanos());
    let json = serde_json::to_string(&sections).map_err(|e| e.to_string())?;
    let passages = store.with_conn(|conn| {
        // One transaction: the old copy only goes if the new one is in.
        let tx = conn.unchecked_transaction()?;
        if let Some(old) = &old {
            delete_rows(&tx, old)?;
        }
        tx.execute(
            "INSERT INTO user_sources (id, notebook_id, title, kind, sections_json, added_at, note_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, notebook_id, title, kind, json, now.as_millis() as i64, note_id],
        )?;
        let mut n = 0;
        {
            let mut chunk = tx.prepare("INSERT INTO user_source_chunks (source_id, notebook_id, section, text) VALUES (?1, ?2, ?3, ?4)")?;
            let mut fts = tx.prepare("INSERT INTO user_source_fts (rowid, title, section, text) VALUES (?1, ?2, ?3, ?4)")?;
            for s in &sections {
                for text in windows(&s.text) {
                    chunk.execute(params![id, notebook_id, s.section, text])?;
                    fts.execute(params![tx.last_insert_rowid(), title, s.section, text])?;
                    n += 1;
                }
            }
        }
        tx.commit()?;
        Ok(n)
    })?;
    Ok(UserSource { id, title, kind: kind.into(), added_at: now.as_millis() as i64, passages, embedded: 0 })
}

pub fn list(store: &AppStateStore, notebook_id: &str) -> Result<Vec<UserSource>, String> {
    store.with_conn(|conn| {
        let mut st = conn.prepare(
            "SELECT s.id, s.title, s.kind, s.added_at, count(c.id), count(CASE WHEN c.vector_model = ?2 THEN 1 END)
             FROM user_sources s LEFT JOIN user_source_chunks c ON c.source_id = s.id
             WHERE s.notebook_id = ?1 GROUP BY s.id ORDER BY s.added_at",
        )?;
        let rows = st.query_map(params![notebook_id, encoders::EMBEDDER.id], |r| {
            Ok(UserSource { id: r.get(0)?, title: r.get(1)?, kind: r.get(2)?, added_at: r.get(3)?, passages: r.get(4)?, embedded: r.get(5)? })
        })?;
        rows.collect()
    })
}

/// Title and full text of a source.
pub fn get(store: &AppStateStore, id: &str) -> Result<Option<(String, Vec<Section>)>, String> {
    use rusqlite::OptionalExtension;
    let row: Option<(String, String)> = store.with_conn(|conn| {
        conn.query_row("SELECT title, sections_json FROM user_sources WHERE id = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?))).optional()
    })?;
    row.map(|(title, json)| Ok((title, serde_json::from_str(&json).map_err(|e| e.to_string())?))).transpose()
}

fn delete_rows(conn: &rusqlite::Connection, id: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM user_source_fts WHERE rowid IN (SELECT id FROM user_source_chunks WHERE source_id = ?1)", params![id])?;
    conn.execute("DELETE FROM user_source_chunks WHERE source_id = ?1", params![id])?;
    conn.execute("DELETE FROM user_sources WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn remove(store: &AppStateStore, id: &str) -> Result<(), String> {
    store.with_conn(|conn| {
        let tx = conn.unchecked_transaction()?;
        delete_rows(&tx, id)?;
        tx.commit()
    })
}

// ---------------------------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------------------------

/// The notebook's best own passages for a query: keyword and (given `query_vector`) meaning,
/// fused like the library's.
pub fn search(store: &AppStateStore, notebook_id: &str, query: &str, query_vector: Option<&[f32]>, limit: usize) -> Result<Vec<GroundedChunkResult>, String> {
    // Every word quoted, so nothing in a question is read as FTS syntax.
    let words: Vec<String> = query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| format!("\"{}\"", w))
        .collect();
    store.with_conn(|conn| {
        let mut lexical: Vec<(u64, usize)> = Vec::new();
        if !words.is_empty() {
            let mut st = conn.prepare_cached(
                "SELECT f.rowid FROM user_source_fts f JOIN user_source_chunks c ON c.id = f.rowid
                 WHERE user_source_fts MATCH ?1 AND c.notebook_id = ?2
                 ORDER BY bm25(user_source_fts, 3.0, 1.5, 1.0) LIMIT 30",
            )?;
            for (i, id) in st.query_map(params![words.join(" OR "), notebook_id], |r| r.get::<_, i64>(0))?.enumerate() {
                lexical.push((id? as u64, i + 1));
            }
        }
        let mut dense: Vec<(u64, f32)> = Vec::new();
        if let Some(q) = query_vector {
            let mut st = conn.prepare_cached("SELECT id, vector FROM user_source_chunks WHERE notebook_id = ?1 AND vector_model = ?2")?;
            let mut rows = st.query(params![notebook_id, encoders::EMBEDDER.id])?;
            while let Some(r) = rows.next()? {
                let blob = r.get_ref(1)?.as_blob().unwrap_or_default();
                let dot = blob.chunks_exact(4).zip(q).map(|(b, x)| f32::from_le_bytes([b[0], b[1], b[2], b[3]]) * x).sum();
                dense.push((r.get::<_, i64>(0)? as u64, dot));
            }
            dense.sort_by(|a, b| b.1.total_cmp(&a.1));
            dense.truncate(30);
        }
        let dense: Vec<(u64, usize)> = dense.iter().enumerate().map(|(i, (id, _))| (*id, i + 1)).collect();

        let mut st = conn.prepare_cached(
            "SELECT c.section, c.text, s.id, s.title FROM user_source_chunks c JOIN user_sources s ON s.id = c.source_id WHERE c.id = ?1",
        )?;
        rrf::calculate_rrf(&dense, &lexical)
            .into_iter()
            .take(limit)
            .map(|c| {
                st.query_row(params![c.chunk_id as i64], |r| {
                    Ok(GroundedChunkResult {
                        chunk_id: ID_BASE + c.chunk_id,
                        article_id: 0,
                        section_path: r.get(0)?,
                        text: r.get(1)?,
                        source_id: Some(r.get(2)?),
                        article_title: r.get(3)?,
                        stratum: 0,
                        rrf_score: c.rrf_score,
                    })
                })
            })
            .collect()
    })
}

// ---------------------------------------------------------------------------------------------
// Background embedding
// ---------------------------------------------------------------------------------------------

/// Searches in progress; indexing pauses while there are any.
static SEARCHES: AtomicUsize = AtomicUsize::new(0);
static INDEXING: AtomicBool = AtomicBool::new(false);

/// Held for the length of a search.
pub struct SearchPriority(());

impl SearchPriority {
    pub fn take() -> Self {
        SEARCHES.fetch_add(1, Ordering::SeqCst);
        Self(())
    }
}

impl Drop for SearchPriority {
    fn drop(&mut self) {
        SEARCHES.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Embed every passage that isn't yet, on a background thread. Does nothing if that's already
/// happening or the embedder isn't installed.
pub fn start_indexing() {
    if !encoders::is_installed(&encoders::EMBEDDER) || INDEXING.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(|| {
        let store = crate::get_state_store();
        let result = loop {
            while SEARCHES.load(Ordering::SeqCst) > 0 {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            match embed_next(store) {
                Ok(true) => {}
                Ok(false) => break Ok(()),
                Err(e) => break Err(e),
            }
        };
        INDEXING.store(false, Ordering::SeqCst);
        match result {
            // Something may have been added between the last look and clearing the flag.
            Ok(()) if pending(store) => start_indexing(),
            Ok(()) => {}
            Err(e) => log::warn!("[Sources] indexing stopped, keyword search still works: {}", e),
        }
    });
}

fn pending(store: &AppStateStore) -> bool {
    store
        .with_conn(|c| c.query_row("SELECT EXISTS(SELECT 1 FROM user_source_chunks WHERE vector_model IS NOT ?1)", params![encoders::EMBEDDER.id], |r| r.get(0)))
        .unwrap_or(false)
}

/// Embed one passage (one at a time, so a search never waits for more than one). False when done.
fn embed_next(store: &AppStateStore) -> Result<bool, String> {
    use rusqlite::OptionalExtension;
    let next: Option<(i64, String, String, String)> = store.with_conn(|c| {
        c.query_row(
            "SELECT c.id, s.title, c.section, c.text FROM user_source_chunks c JOIN user_sources s ON s.id = c.source_id
             WHERE c.vector_model IS NOT ?1 LIMIT 1",
            params![encoders::EMBEDDER.id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()
    })?;
    let Some((id, title, section, text)) = next else { return Ok(false) };
    let passage = encoders::passage_text(&title, &section, &text);
    let vector = encoders::embed_documents(&[passage.as_str()], 1)?.pop().ok_or("Embedding returned no vector")?;
    let blob: Vec<u8> = vector.iter().flat_map(|x| x.to_le_bytes()).collect();
    store.with_conn(|c| {
        c.execute("UPDATE user_source_chunks SET vector = ?2, vector_model = ?3 WHERE id = ?1", params![id, blob, encoders::EMBEDDER.id])
    })?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> (tempfile::TempDir, AppStateStore) {
        let dir = tempfile::tempdir().unwrap();
        let s = AppStateStore::new(dir.path().join("app_state.sqlite"));
        s.init_schema().unwrap();
        (dir, s)
    }

    #[test]
    fn added_sources_are_searchable_only_in_their_notebook() {
        let (_d, s) = store();
        let md = b"# Field notes\nintro\n## Soil\nThe loam near the creek drains poorly.\n## Birds\nSaw two herons.";
        let src = add(&s, "nb", "Field notes.md", md, None).unwrap();
        assert_eq!((src.title.as_str(), src.passages), ("Field notes", 3));

        // Punctuation and FTS operators in a question are harmless.
        let hits = search(&s, "nb", "How does the \"loam\" drain? NOT (near* OR", None, 5).unwrap();
        assert_eq!(hits[0].section_path, "Field notes > Soil");
        assert_eq!(hits[0].source_id.as_deref(), Some(src.id.as_str()));
        assert!(hits[0].chunk_id > ID_BASE);
        assert!(search(&s, "other", "loam", None, 5).unwrap().is_empty());
        assert!(search(&s, "nb", "?!", None, 5).unwrap().is_empty());

        remove(&s, &src.id).unwrap();
        assert!(search(&s, "nb", "loam", None, 5).unwrap().is_empty());
        assert!(get(&s, &src.id).unwrap().is_none());
    }

    #[test]
    fn copying_a_note_again_replaces_only_its_own_copy() {
        let (_d, s) = store();
        let paper = add(&s, "nb", "Report.md", b"the published paper", None).unwrap();
        let first = add(&s, "nb", "Report.md", b"my first draft", Some("note1")).unwrap();
        assert_eq!(first.title, "Report (2)");
        let second = add(&s, "nb", "Renamed.md", b"my second draft", Some("note1")).unwrap();
        let ids: Vec<String> = list(&s, "nb").unwrap().into_iter().map(|x| x.id).collect();
        assert_eq!(ids, [paper.id, second.id]);
        assert!(search(&s, "nb", "first", None, 5).unwrap().is_empty());
        // A copy that can't be read leaves the last one in place.
        assert!(add(&s, "nb", "Renamed.md", b"", Some("note1")).is_err());
        assert_eq!(list(&s, "nb").unwrap().len(), 2);
    }

    #[test]
    fn search_by_meaning_finds_passages_without_shared_words() {
        let (_d, s) = store();
        add(&s, "nb", "a.txt", b"alpha", None).unwrap();
        add(&s, "nb", "b.txt", b"beta", None).unwrap();
        let v: Vec<u8> = [0.0f32, 1.0].iter().flat_map(|x| x.to_le_bytes()).collect();
        s.with_conn(|c| c.execute("UPDATE user_source_chunks SET vector = ?1, vector_model = ?2 WHERE text = 'beta'", params![v, encoders::EMBEDDER.id])).unwrap();
        let hits = search(&s, "nb", "unrelated", Some(&[0.0, 1.0]), 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].text, "beta");
        assert_eq!(list(&s, "nb").unwrap().iter().map(|x| x.embedded).collect::<Vec<_>>(), [0, 1]);
    }

    #[test]
    fn same_title_is_numbered_or_replaced_and_empty_files_are_refused() {
        let (_d, s) = store();
        add(&s, "nb", "n.md", b"one", None).unwrap();
        assert_eq!(add(&s, "nb", "n.md", b"two", None).unwrap().title, "n (2)");
        assert_eq!(list(&s, "nb").unwrap().len(), 2);
        assert!(add(&s, "nb", "e.md", b"  \n", None).unwrap_err().contains("empty"));
        assert!(add(&s, "nb", "bad.pdf", b"%PDF-nope", None).is_err());
        s.delete_notebook("nb").unwrap();
        assert!(list(&s, "nb").unwrap().is_empty());
    }

    #[test]
    fn windows_overlap_and_cover_everything() {
        let text = (0..500).map(|i| format!("w{}", i)).collect::<Vec<_>>().join(" \n");
        let w = windows(&text);
        assert_eq!(w.len(), 3);
        assert!(w[0].starts_with("w0 \nw1") && w[0].ends_with("w219"));
        assert!(w[1].starts_with("w180") && w[2].ends_with("w499"));
        assert!(windows("").is_empty());
        // No spaces at all: still split, on character boundaries.
        let cjk = "図書館".repeat(600);
        assert!(windows(&cjk).len() > 1 && windows(&cjk).iter().all(|w| w.len() < 1700));
    }

    #[test]
    fn headings_inside_code_are_not_sections() {
        let s = markdown_sections("a\n```\n# not a heading\n```\n# B\nb\n");
        assert_eq!(s.len(), 2);
        assert_eq!(s[1], Section { section: "B".into(), text: "b\n".into() });
    }
}
