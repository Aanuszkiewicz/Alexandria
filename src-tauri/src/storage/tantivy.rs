use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};
use tantivy::collector::{DocSetCollector, TopDocs};
use tantivy::query::QueryParser;
use tantivy::schema::*;
use tantivy::{Index, IndexReader, ReloadPolicy, TantivyDocument};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TantivyHit {
    pub chunk_id: u64,
    pub bm25_score: f32,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8,
    pub text: String,
}

use super::WikiChunkRecord;

/// Matches the parser's chunk-id stride (`article_id * 10_000 + position`).
pub const MAX_CHUNKS_PER_ARTICLE: usize = 10_000;

pub struct TantivySearcher {
    index_path: PathBuf,
    index: Index,
    reader: IndexReader,
    chunk_id_field: Field,
    article_id_field: Field,
    article_title_field: Field,
    section_path_field: Field,
    chunk_text_field: Field,
    stratum_field: Field,
}

/// Some Wikipedia headings carry leftover markup (`<span class="anchor">`, `{{IAST|x}}`,
/// `[[a|b]]`, comments). Show only their text.
fn clean_heading(raw: &str) -> String {
    if !raw.contains(['<', '{', '[', '&']) {
        return raw.to_string();
    }
    let mut s = raw.to_string();
    for (open, close) in [("<!--", "-->"), ("<", ">"), ("{{", "}}"), ("[[", "]]")] {
        while let Some(start) = s.find(open) {
            let Some(len) = s[start..].find(close) else { break };
            // Templates and links keep their last part, which is the text they display.
            let shown = if open.starts_with('<') { "" } else { s[start + 2..start + len].rsplit('|').next().unwrap_or("") }.to_string();
            let shown = match shown.as_str() {
                "nbnd" | "snd" | "spnd" | "ndash" | "nbndash" | "en dash" => "–",
                "nbsp" => " ",
                other => other,
            };
            s.replace_range(start..start + len + close.len(), shown);
        }
    }
    let s = s.replace("&nbsp;", " ").replace("&ndash;", "–").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Lowercase words, split as the index splits them ("Newton's" is "newton" and "s").
fn plain_words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_lowercase).collect()
}

impl TantivySearcher {
    /// Build the standard Tantivy schema for WikiChunkRecord per [[tantivy-bm25-lexical-index]]:
    /// - chunk_id: u64 (INDEXED | STORED | FAST)
    /// - article_id: u64 (INDEXED | STORED | FAST)
    /// - article_title: text (TEXT | STORED) - Query Boost: 3.0x
    /// - section_path: text (TEXT | STORED) - Query Boost: 1.5x
    /// - chunk_text: text (TEXT | STORED) - Query Boost: 1.0x
    /// - stratum: u64 (INDEXED | STORED | FAST)
    pub fn build_schema() -> Schema {
        let mut builder = Schema::builder();
        builder.add_u64_field("chunk_id", INDEXED | STORED | FAST);
        builder.add_u64_field("article_id", INDEXED | STORED | FAST);
        builder.add_text_field("article_title", TEXT | STORED);
        builder.add_text_field("section_path", TEXT | STORED);
        builder.add_text_field("chunk_text", TEXT | STORED);
        builder.add_u64_field("stratum", INDEXED | STORED | FAST);
        builder.build()
    }

    /// Open an existing Tantivy index or create a new one at `index_path`.
    pub fn open_or_create<P: AsRef<Path>>(index_path: P) -> Result<Self, String> {
        let path = index_path.as_ref().to_path_buf();
        std::fs::create_dir_all(&path).map_err(|e| format!("Failed to create tantivy dir: {}", e))?;

        let schema = Self::build_schema();
        let index = if Index::open_in_dir(&path).is_ok() {
            Index::open_in_dir(&path).map_err(|e| format!("Failed opening tantivy index: {}", e))?
        } else {
            Index::create_in_dir(&path, schema.clone())
                .map_err(|e| format!("Failed creating tantivy index: {}", e))?
        };

        let current_schema = index.schema();
        let chunk_id_field = current_schema
            .get_field("chunk_id")
            .map_err(|_| "Missing chunk_id in tantivy schema".to_string())?;
        let article_id_field = current_schema
            .get_field("article_id")
            .map_err(|_| "Missing article_id in tantivy schema".to_string())?;
        let article_title_field = current_schema
            .get_field("article_title")
            .map_err(|_| "Missing article_title in tantivy schema".to_string())?;
        let section_path_field = current_schema
            .get_field("section_path")
            .map_err(|_| "Missing section_path in tantivy schema".to_string())?;
        let chunk_text_field = current_schema
            .get_field("chunk_text")
            .map_err(|_| "Missing chunk_text in tantivy schema".to_string())?;
        let stratum_field = current_schema
            .get_field("stratum")
            .map_err(|_| "Missing stratum in tantivy schema".to_string())?;

        let reader = index
            .reader_builder()
            .reload_policy(ReloadPolicy::OnCommitWithDelay)
            .try_into()
            .map_err(|e| format!("Failed creating tantivy reader: {}", e))?;

        Ok(Self {
            index_path: path,
            index,
            reader,
            chunk_id_field,
            article_id_field,
            article_title_field,
            section_path_field,
            chunk_text_field,
            stratum_field,
        })
    }

    /// A writer for bulk ingestion: call [`Self::add_chunks`] repeatedly, then commit once.
    pub fn bulk_writer(&self, memory_budget_bytes: usize) -> Result<tantivy::IndexWriter, String> {
        self.index
            .writer(memory_budget_bytes)
            .map_err(|e| format!("Failed acquiring index writer: {}", e))
    }

    /// Add chunks to `writer` without committing.
    pub fn add_chunks(&self, writer: &tantivy::IndexWriter, chunks: &[WikiChunkRecord]) -> Result<(), String> {
        for chunk in chunks {
            let mut doc = TantivyDocument::default();
            doc.add_u64(self.chunk_id_field, chunk.chunk_id);
            doc.add_u64(self.article_id_field, chunk.article_id as u64);
            doc.add_text(self.article_title_field, &chunk.article_title);
            doc.add_text(self.section_path_field, &chunk.section_path);
            doc.add_text(self.chunk_text_field, &chunk.text);
            doc.add_u64(self.stratum_field, chunk.stratum as u64);
            writer.add_document(doc).map_err(|e| format!("Error adding document: {}", e))?;
        }
        Ok(())
    }

    /// Index a batch of WikiChunkRecords and commit.
    pub fn index_chunks(&self, chunks: &[WikiChunkRecord]) -> Result<usize, String> {
        if chunks.is_empty() {
            return Ok(0);
        }

        // 50 MB memory budget for the index writer
        let mut writer = self
            .index
            .writer(50_000_000)
            .map_err(|e| format!("Failed acquiring index writer: {}", e))?;

        self.add_chunks(&writer, chunks)?;

        writer.commit().map_err(|e| format!("Failed committing tantivy writer: {}", e))?;
        self.reader.reload().map_err(|e| format!("Failed reloading reader: {}", e))?;

        Ok(chunks.len())
    }

    /// BM25 field boosted search:
    /// - article_title: 3.0x
    /// - section_path: 1.5x
    /// - chunk_text: 1.0x
    pub fn search_bm25(&self, query_str: &str, top_k: usize) -> Result<Vec<TantivyHit>, String> {
        self.search_bm25_in(query_str, top_k, None)
    }

    /// [`Self::search_bm25`] within some articles only.
    pub fn search_bm25_in(&self, query_str: &str, top_k: usize, articles: Option<&[u32]>) -> Result<Vec<TantivyHit>, String> {
        // A question is words, not query syntax: "-40 degrees" excludes nothing. Lowercase because
        // AND, OR, NOT and IN are operators in capitals.
        let words = plain_words(query_str).join(" ");
        if words.is_empty() {
            return Ok(Vec::new());
        }

        let searcher = self.reader.searcher();
        let mut query_parser = QueryParser::for_index(
            &self.index,
            vec![
                self.article_title_field,
                self.section_path_field,
                self.chunk_text_field,
            ],
        );

        // Authoritative boosting weights per [[tantivy-bm25-lexical-index]]
        query_parser.set_field_boost(self.article_title_field, 3.0);
        query_parser.set_field_boost(self.section_path_field, 1.5);
        query_parser.set_field_boost(self.chunk_text_field, 1.0);

        let mut query = query_parser.parse_query(&words).map_err(|e| format!("Query parse error: {}", e))?;
        if let Some(ids) = articles {
            use tantivy::query::{BooleanQuery, Occur, Query, TermQuery};
            let ids = ids
                .iter()
                .map(|id| {
                    let term = tantivy::Term::from_field_u64(self.article_id_field, *id as u64);
                    (Occur::Should, Box::new(TermQuery::new(term, IndexRecordOption::Basic)) as Box<dyn Query>)
                })
                .collect();
            query = Box::new(BooleanQuery::new(vec![(Occur::Must, query), (Occur::Must, Box::new(BooleanQuery::new(ids)))]));
        }

        let top_docs = searcher
            .search(&query, &TopDocs::with_limit(top_k.max(1)))
            .map_err(|e| format!("Tantivy search error: {}", e))?;

        let mut hits = Vec::with_capacity(top_docs.len());
        for (score, doc_address) in top_docs {
            let doc: TantivyDocument = searcher
                .doc(doc_address)
                .map_err(|e| format!("Error retrieving document: {}", e))?;

            let chunk_id = doc
                .get_first(self.chunk_id_field)
                .and_then(|v| match v {
                    OwnedValue::U64(n) => Some(*n),
                    _ => None,
                })
                .unwrap_or(0);

            let article_id = doc
                .get_first(self.article_id_field)
                .and_then(|v| match v {
                    OwnedValue::U64(n) => Some(*n as u32),
                    _ => None,
                })
                .unwrap_or(0);

            let article_title = doc
                .get_first(self.article_title_field)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default();

            let section_path = clean_heading(&doc
                .get_first(self.section_path_field)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default());

            let text = doc
                .get_first(self.chunk_text_field)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default();

            let stratum = doc
                .get_first(self.stratum_field)
                .and_then(|v| match v {
                    OwnedValue::U64(n) => Some(*n as u8),
                    _ => None,
                })
                .unwrap_or(0);

            hits.push(TantivyHit {
                chunk_id,
                bm25_score: score,
                article_id,
                article_title,
                section_path,
                stratum,
                text,
            });
        }

        Ok(hits)
    }

    /// Retrieve a single chunk record by primary chunk_id key.
    pub fn get_chunk_by_id(&self, target_chunk_id: u64) -> Result<Option<TantivyHit>, String> {
        let searcher = self.reader.searcher();
        let term = tantivy::Term::from_field_u64(self.chunk_id_field, target_chunk_id);
        let term_query = tantivy::query::TermQuery::new(term, tantivy::schema::IndexRecordOption::Basic);

        let top_docs = searcher
            .search(&term_query, &TopDocs::with_limit(1))
            .map_err(|e| format!("Tantivy lookup error: {}", e))?;

        if let Some((score, doc_address)) = top_docs.first() {
            let doc: TantivyDocument = searcher
                .doc(*doc_address)
                .map_err(|e| format!("Error retrieving document: {}", e))?;

            let chunk_id = doc
                .get_first(self.chunk_id_field)
                .and_then(|v| match v {
                    OwnedValue::U64(n) => Some(*n),
                    _ => None,
                })
                .unwrap_or(target_chunk_id);

            let article_id = doc
                .get_first(self.article_id_field)
                .and_then(|v| match v {
                    OwnedValue::U64(n) => Some(*n as u32),
                    _ => None,
                })
                .unwrap_or(0);

            let article_title = doc
                .get_first(self.article_title_field)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default();

            let section_path = clean_heading(&doc
                .get_first(self.section_path_field)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default());

            let text = doc
                .get_first(self.chunk_text_field)
                .and_then(|v| match v {
                    OwnedValue::Str(s) => Some(s.clone()),
                    _ => None,
                })
                .unwrap_or_default();

            let stratum = doc
                .get_first(self.stratum_field)
                .and_then(|v| match v {
                    OwnedValue::U64(n) => Some(*n as u8),
                    _ => None,
                })
                .unwrap_or(0);

            return Ok(Some(TantivyHit {
                chunk_id,
                bm25_score: *score,
                article_id,
                article_title,
                section_path,
                stratum,
                text,
            }));
        }

        Ok(None)
    }

    /// The article with exactly this title (ignoring case).
    pub fn article_id_by_title(&self, title: &str) -> Result<Option<u32>, String> {
        let searcher = self.reader.searcher();
        let words = plain_words(title);
        if words.is_empty() {
            return Ok(None);
        }
        let query = QueryParser::for_index(&self.index, vec![self.article_title_field])
            .parse_query(&format!("\"{}\"", words.join(" ")))
            .map_err(|e| format!("Failed parsing title query: {}", e))?;
        // The phrase also matches longer titles ("Rome" -> "Ancient Rome"); shorter ones score higher.
        let candidates = searcher
            .search(&query, &TopDocs::with_limit(500))
            .map_err(|e| format!("Error looking up the title: {}", e))?;
        for (_score, addr) in &candidates {
            let doc: TantivyDocument = searcher.doc(*addr).map_err(|e| format!("Error retrieving doc: {}", e))?;
            if let (Some(OwnedValue::Str(t)), Some(OwnedValue::U64(id))) = (doc.get_first(self.article_title_field), doc.get_first(self.article_id_field)) {
                if t.eq_ignore_ascii_case(title) {
                    return Ok(Some(*id as u32));
                }
            }
        }
        Ok(None)
    }

    /// Retrieve all chunk records belonging to an article by exact/case-insensitive title.
    pub fn get_article_chunks_by_title(&self, title: &str) -> Result<Vec<TantivyHit>, String> {
        let searcher = self.reader.searcher();
        let Some(article_id) = self.article_id_by_title(title)? else { return Ok(Vec::new()) };
        let by_id = tantivy::query::TermQuery::new(
            tantivy::Term::from_field_u64(self.article_id_field, article_id as u64),
            IndexRecordOption::Basic,
        );
        let top_docs = searcher
            .search(&by_id, &TopDocs::with_limit(MAX_CHUNKS_PER_ARTICLE))
            .map_err(|e| format!("Error querying tantivy for article chunks: {}", e))?;

        let mut hits = Vec::new();
        for (_score, doc_address) in top_docs {
            let doc: TantivyDocument = searcher
                .doc(doc_address)
                .map_err(|e| format!("Error retrieving doc: {}", e))?;

            let chunk_id = doc
                .get_first(self.chunk_id_field)
                .and_then(|v| match v { OwnedValue::U64(n) => Some(*n), _ => None })
                .unwrap_or_default();
            let article_id = doc
                .get_first(self.article_id_field)
                .and_then(|v| match v { OwnedValue::U64(n) => Some(*n as u32), _ => None })
                .unwrap_or(0);
            let article_title = doc
                .get_first(self.article_title_field)
                .and_then(|v| match v { OwnedValue::Str(s) => Some(s.clone()), _ => None })
                .unwrap_or_default();
            let section_path = clean_heading(&doc
                .get_first(self.section_path_field)
                .and_then(|v| match v { OwnedValue::Str(s) => Some(s.clone()), _ => None })
                .unwrap_or_default());
            let text = doc
                .get_first(self.chunk_text_field)
                .and_then(|v| match v { OwnedValue::Str(s) => Some(s.clone()), _ => None })
                .unwrap_or_default();
            let stratum = doc
                .get_first(self.stratum_field)
                .and_then(|v| match v { OwnedValue::U64(n) => Some(*n as u8), _ => None })
                .unwrap_or(0);

            if article_title.eq_ignore_ascii_case(title) {
                hits.push(TantivyHit {
                    chunk_id,
                    bm25_score: 1.0,
                    article_id,
                    article_title,
                    section_path,
                    stratum,
                    text,
                });
            }
        }

        hits.sort_by_key(|h| h.chunk_id);
        Ok(hits)
    }

    /// Total indexed passages.
    pub fn num_docs(&self) -> u64 {
        self.reader.searcher().num_docs()
    }

    /// Distinct article titles matching `query` (title words + prefix on the last word).
    /// An empty query lists titles in index order. Used for pin autocomplete and the library view.
    pub fn search_titles(&self, query: &str, limit: usize) -> Result<Vec<String>, String> {
        use tantivy::query::{AllQuery, BooleanQuery, Occur, Query, RegexQuery};

        let searcher = self.reader.searcher();
        let words = plain_words(query);

        let boxed: Box<dyn Query> = if words.is_empty() {
            Box::new(AllQuery)
        } else {
            let mut clauses: Vec<(Occur, Box<dyn Query>)> = Vec::new();
            let (last, rest) = words.split_last().unwrap();
            for w in rest {
                let term = tantivy::Term::from_field_text(self.article_title_field, w);
                clauses.push((
                    Occur::Must,
                    Box::new(tantivy::query::TermQuery::new(term, IndexRecordOption::Basic)),
                ));
            }
            let prefix = RegexQuery::from_pattern(&format!("{}.*", regex_escape(last)), self.article_title_field)
                .map_err(|e| format!("Invalid title prefix: {}", e))?;
            clauses.push((Occur::Must, Box::new(prefix)));
            Box::new(BooleanQuery::new(clauses))
        };

        let mut titles: Vec<String> = Vec::new();
        let mut add = |addr: tantivy::DocAddress| -> Result<(), String> {
            let doc: TantivyDocument = searcher.doc(addr).map_err(|e| format!("Error retrieving doc: {}", e))?;
            if let Some(OwnedValue::Str(t)) = doc.get_first(self.article_title_field) {
                if !titles.iter().any(|x| x.eq_ignore_ascii_case(t)) {
                    titles.push(t.clone());
                }
            }
            Ok(())
        };
        // Whole-word matches score highest for the shortest title, so this finds "Art" itself among
        // everything that starts with "art".
        if !words.is_empty() {
            let exact = words
                .iter()
                .map(|w| {
                    let term = tantivy::Term::from_field_text(self.article_title_field, w);
                    (Occur::Must, Box::new(tantivy::query::TermQuery::new(term, IndexRecordOption::WithFreqs)) as Box<dyn Query>)
                })
                .collect();
            let top = searcher
                .search(&BooleanQuery::new(exact), &TopDocs::with_limit(300))
                .map_err(|e| format!("Title search error: {}", e))?;
            for (_score, addr) in top {
                add(addr)?;
            }
        }
        // Then one passage per article, so one long article can't fill the list.
        let found = searcher.search(boxed.as_ref(), &DocSetCollector).map_err(|e| format!("Title search error: {}", e))?;
        let mut found: Vec<_> = found.into_iter().collect();
        found.sort_unstable();
        let mut articles = std::collections::HashSet::new();
        let mut segment: Option<(u32, tantivy::columnar::Column<u64>)> = None;
        for addr in found {
            if segment.as_ref().map(|(ord, _)| *ord) != Some(addr.segment_ord) {
                let ids = searcher.segment_reader(addr.segment_ord).fast_fields().u64("article_id").map_err(|e| e.to_string())?;
                segment = Some((addr.segment_ord, ids));
            }
            let id = segment.as_ref().and_then(|(_, ids)| ids.first(addr.doc_id));
            if articles.insert(id) {
                add(addr)?;
            }
            if articles.len() >= 200 {
                break;
            }
        }
        // The title typed, then titles that start with it, then the rest; shorter first.
        let typed = words.join(" ");
        titles.sort_by_cached_key(|t| {
            let t = plain_words(t).join(" ");
            (t != typed, !t.starts_with(&typed), if typed.is_empty() { 0 } else { t.len() }, t)
        });
        titles.truncate(limit);
        Ok(titles)
    }

    pub fn index_path(&self) -> &Path {
        &self.index_path
    }
}

fn regex_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if "\\.+*?()|[]{}^$#&-~".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_lose_leftover_markup() {
        let cases = [
            ("Capital as symbol<span class=\"anchor\" id=\"capital as symbol\"></span>", "Capital as symbol"),
            ("Action > <span class=\"anchor\" id=\"3–4 June\"></span> 3–4 June", "Action > 3–4 June"),
            ("Midlife > Accepting {{IAST|vanaprastha}}", "Midlife > Accepting vanaprastha"),
            ("Second voyage (1772{{nbnd}}1775)", "Second voyage (1772–1775)"),
            ("Twin towns&nbsp;– sister cities", "Twin towns – sister cities"),
            ("<!--==Legacy== {{Expand|date=2024}} the [[Warning System]].-->  In culture > Film", "In culture > Film"),
            ("The [[Knot (unit)|knot]]", "The knot"),
            ("Unclosed {{thing", "Unclosed {{thing"),
            ("History > Origins", "History > Origins"),
        ];
        for (raw, want) in cases {
            assert_eq!(clean_heading(raw), want);
        }
    }
    use tempfile::tempdir;

    fn titled(titles: &[(&str, usize)]) -> (tempfile::TempDir, TantivySearcher) {
        let dir = tempdir().unwrap();
        let index = TantivySearcher::open_or_create(dir.path()).unwrap();
        let mut chunks = Vec::new();
        for (a, (title, passages)) in titles.iter().enumerate() {
            for p in 0..*passages {
                chunks.push(WikiChunkRecord {
                    chunk_id: (a * 10_000 + p) as u64,
                    article_id: a as u32,
                    article_title: title.to_string(),
                    section_path: "Lead Section".into(),
                    stratum: 0,
                    text: format!("water freezes at 40 degrees, passage {}", p),
                    vector: vec![0.0; 256],
                });
            }
        }
        index.index_chunks(&chunks).unwrap();
        (dir, index)
    }

    #[test]
    fn title_search_finds_the_exact_title_and_ignores_punctuation() {
        // Long articles come first in the index and would fill the list.
        let (_d, s) = titled(&[("Artificial intelligence", 400), ("Artery", 400), ("Islamic art", 5), ("Newton's laws of motion", 3), ("Spider-Man", 2), ("Art", 1)]);
        assert_eq!(s.search_titles("art", 3).unwrap(), ["Art", "Artery", "Artificial intelligence"]);
        assert_eq!(s.search_titles("newton's l", 5).unwrap(), ["Newton's laws of motion"]);
        assert_eq!(s.search_titles("Spider-Man", 5).unwrap(), ["Spider-Man"]);
        assert_eq!(s.search_titles("", 10).unwrap().len(), 6);
        assert_eq!(s.article_id_by_title("newton's laws of motion").unwrap(), Some(3));
        assert_eq!(s.article_id_by_title("Newton").unwrap(), None);
    }

    #[test]
    fn questions_are_words_not_query_syntax() {
        let (_d, s) = titled(&[("Ice", 2), ("Water", 2)]);
        for q in ["does water freeze at -40 degrees", "water AND NOT degrees", "degrees title:(", "\"degrees"] {
            assert!(!s.search_bm25(q, 5).unwrap().is_empty(), "{}", q);
        }
        assert!(s.search_bm25("?!", 5).unwrap().is_empty());
        let only = s.search_bm25_in("water degrees", 10, Some(&[0])).unwrap();
        assert!(only.len() == 2 && only.iter().all(|h| h.article_id == 0));
        assert!(s.search_bm25_in("water", 10, Some(&[])).unwrap().is_empty());
    }

    fn sample_chunks() -> Vec<WikiChunkRecord> {
        vec![
            WikiChunkRecord {
                chunk_id: 1000001,
                article_id: 28491,
                article_title: "Fast ion conductor".to_string(),
                section_path: "Applications > Solid electrolytes".to_string(),
                stratum: 0,
                text: "Solid ion conductors allow the rapid migration of ions through a rigid crystal lattice. In solid-state battery applications, these materials substitute flammable liquid organic electrolytes.".to_string(),
                vector: vec![0.1; 256],
            },
            WikiChunkRecord {
                chunk_id: 1000002,
                article_id: 19482,
                article_title: "Solid-state battery".to_string(),
                section_path: "Failure mechanisms > Dendrite growth".to_string(),
                stratum: 0,
                text: "Dendrite penetration across ceramic separators remains the principal failure mechanism during high-rate charging. Localized current constriction induces short circuits.".to_string(),
                vector: vec![0.2; 256],
            },
            WikiChunkRecord {
                chunk_id: 1000003,
                article_id: 48291,
                article_title: "James Webb Space Telescope".to_string(),
                section_path: "Instruments > NIRCam".to_string(),
                stratum: 0,
                text: "The Near-Infrared Camera (NIRCam) is an infrared imager with spectral coverage from 0.6 µm to 5 µm. NIRCam also serves as the observatory wavefront sensor.".to_string(),
                vector: vec![0.3; 256],
            },
        ]
    }

    #[test]
    fn test_tantivy_index_and_search() {
        let dir = tempdir().unwrap();
        let searcher = TantivySearcher::open_or_create(dir.path()).unwrap();
        let chunks = sample_chunks();

        let count = searcher.index_chunks(&chunks).unwrap();
        assert_eq!(count, 3);

        // 1. Keyword search targeting specific section
        let hits = searcher.search_bm25("NIRCam wavefront", 5).unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].chunk_id, 1000003);
        assert_eq!(hits[0].article_title, "James Webb Space Telescope");

        // 2. Verify Title Boost: searching "Solid-state battery" should rank article with title boost 3.0x first
        let hits_title = searcher.search_bm25("Solid-state battery", 5).unwrap();
        assert_eq!(hits_title[0].chunk_id, 1000002);
        assert_eq!(hits_title[0].article_title, "Solid-state battery");

        // 3. Lookup by chunk_id
        let single_chunk = searcher.get_chunk_by_id(1000001).unwrap();
        assert!(single_chunk.is_some());
        let chunk = single_chunk.unwrap();
        assert_eq!(chunk.article_title, "Fast ion conductor");
    }

    #[test]
    fn test_get_article_chunks_by_title() {
        let dir = tempdir().unwrap();
        let searcher = TantivySearcher::open_or_create(dir.path()).unwrap();
        let chunks = vec![
            WikiChunkRecord {
                chunk_id: 2000001,
                article_id: 101,
                article_title: "Constitution of the United States".to_string(),
                section_path: "Preamble & Foundational Principles".to_string(),
                stratum: 0,
                text: "We the People of the United States...".to_string(),
                vector: vec![0.1; 256],
            },
            WikiChunkRecord {
                chunk_id: 2000002,
                article_id: 101,
                article_title: "Constitution of the United States".to_string(),
                section_path: "Article I > Legislative Framework".to_string(),
                stratum: 0,
                text: "All legislative Powers herein granted shall be vested in a Congress...".to_string(),
                vector: vec![0.2; 256],
            },
        ];

        searcher.index_chunks(&chunks).unwrap();
        let hits = searcher.get_article_chunks_by_title("Constitution of the United States").unwrap();
        assert_eq!(hits.len(), 2);

        // Distinct-title autocomplete with prefix on the last word
        assert_eq!(searcher.search_titles("constitution of the uni", 10).unwrap(), vec!["Constitution of the United States".to_string()]);
        assert_eq!(searcher.search_titles("", 10).unwrap().len(), 1);
        assert!(searcher.search_titles("zzz", 10).unwrap().is_empty());
        assert_eq!(searcher.num_docs(), 2);
    }
}
