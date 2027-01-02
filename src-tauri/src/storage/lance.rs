use std::path::{Path, PathBuf};
use std::sync::Arc;
use serde::{Deserialize, Serialize};

use arrow_array::types::Float32Type;
use arrow_array::{
    Array, ArrayRef, FixedSizeListArray, RecordBatch, StringArray, UInt32Array, UInt64Array,
    UInt8Array,
};
use arrow_schema::{DataType, Field, Schema};
use futures::TryStreamExt;
use lancedb::connection::Connection;
use lancedb::query::{ExecutableQuery, QueryBase, Select};
use lancedb::connect;

use super::titles::{plain_words, Titles, TitlesBuilder};

pub const EMBEDDING_DIM: usize = 256;
pub const TABLE_NAME: &str = "chunks";
/// The columns keyword search reads, and how much a match in each counts.
const TEXT_COLUMNS: [(&str, f32); 3] = [("article_title", 3.0), ("section_path", 1.5), ("text", 1.0)];
/// Columns rows are looked up by.
const ID_COLUMNS: [&str; 2] = ["chunk_id", "article_id"];
/// Below this many rows, exact (flat) vector search is used instead of an ANN index.
pub const MIN_ROWS_FOR_ANN: usize = 10_000;

/// How [`LanceStorage::search_knn_with`] searches. Without an index (small tables) every mode
/// is exact.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum KnnMode {
    /// Scan every vector.
    Exact,
    /// IVF index: probe `nprobes` partitions; re-score `refine_factor × k` hits with full vectors
    /// (0 = off).
    Ann { nprobes: usize, refine_factor: u32 },
}

impl Default for KnnMode {
    /// Measured on the 293k-passage Vital library (`examples/ann_recall.rs`): recall@30 vs exact
    /// search is 98.3% at LanceDB's default (20 probes, no refine) and 100% here, both ~9 ms/query
    /// (exact: 44 ms).
    fn default() -> Self {
        KnnMode::Ann { nprobes: 50, refine_factor: 4 }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WikiChunkRecord {
    pub chunk_id: u64,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8, // 0 = Stratum A (Deep), 1 = Stratum B (Lead)
    pub text: String,
    /// 256-dim embedding. Absent in raw parser output; filled in by the ingest pipeline.
    #[serde(default)]
    pub vector: Vec<f32>,
}

/// Where the library is opened and searched. An open table leaves work on the runtime that first
/// used it, and every later search waits for that work: on a runtime that has ended, forever.
pub(crate) fn runtime() -> &'static tokio::runtime::Runtime {
    static RUNTIME: std::sync::OnceLock<tokio::runtime::Runtime> = std::sync::OnceLock::new();
    RUNTIME.get_or_init(|| tokio::runtime::Runtime::new().expect("async runtime"))
}

/// Run a search on [`runtime`] and collect what it finds.
async fn run(query: impl ExecutableQuery + Send + Sync + 'static) -> Result<Vec<RecordBatch>, String> {
    runtime()
        .spawn(async move { query.execute().await?.try_collect().await })
        .await
        .map_err(|e| format!("Library search stopped: {}", e))?
        .map_err(|e: lancedb::Error| format!("Library search error: {}", e))
}

/// A passage as search returns it.
#[derive(Debug, Clone)]
pub struct Passage {
    pub chunk_id: u64,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8,
    pub text: String,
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

/// What [`LanceStorage::prepare`] got ready.
pub struct Prepared {
    pub titles: Titles,
    pub passages: u64,
    /// Every index is in place and saved.
    pub complete: bool,
}

pub struct LanceStorage {
    db_path: PathBuf,
    /// Opened on first search and kept: reopening reads the manifest and index metadata again.
    table: tokio::sync::OnceCell<lancedb::Table>,
}

impl LanceStorage {
    pub fn new(db_path: PathBuf) -> Self {
        Self { db_path, table: tokio::sync::OnceCell::new() }
    }

    /// The `chunks` table for searching, or `None` if nothing has been ingested.
    pub async fn table(&self) -> Result<Option<&lancedb::Table>, String> {
        if let Some(t) = self.table.get() {
            return Ok(Some(t));
        }
        let db = self.connect().await?;
        let names = db.table_names().execute().await.map_err(|e| format!("Failed listing LanceDB tables: {}", e))?;
        if !names.iter().any(|n| n == TABLE_NAME) {
            return Ok(None);
        }
        self.table
            .get_or_try_init(|| async {
                db.open_table(TABLE_NAME).execute().await.map_err(|e| format!("Failed opening table: {}", e))
            })
            .await
            .map(Some)
    }

    /// Establish local connection to embedded LanceDB.
    pub async fn connect(&self) -> Result<Connection, String> {
        let uri = self.db_path.to_str().ok_or_else(|| "Invalid UTF-8 path for LanceDB".to_string())?;
        connect(uri)
            .execute()
            .await
            .map_err(|e| format!("Failed to connect to LanceDB at {}: {}", uri, e))
    }

    /// Arrow logical schema according to [[lancedb-and-arrow-schema]]:
    /// - chunk_id: UInt64
    /// - article_id: UInt32
    /// - article_title: Utf8
    /// - section_path: Utf8
    /// - stratum: UInt8
    /// - text: Utf8
    /// - vector: FixedSizeList<Float32, 256>
    pub fn schema() -> Arc<Schema> {
        Arc::new(Schema::new(vec![
            Field::new("chunk_id", DataType::UInt64, false),
            Field::new("article_id", DataType::UInt32, false),
            Field::new("article_title", DataType::Utf8, false),
            Field::new("section_path", DataType::Utf8, false),
            Field::new("stratum", DataType::UInt8, false),
            Field::new("text", DataType::Utf8, false),
            Field::new(
                "vector",
                DataType::FixedSizeList(
                    Arc::new(Field::new("item", DataType::Float32, true)),
                    EMBEDDING_DIM as i32,
                ),
                true,
            ),
        ]))
    }

    /// Convert a slice of WikiChunkRecords into an Apache Arrow RecordBatch.
    pub fn chunks_to_batch(&self, chunks: &[WikiChunkRecord]) -> Result<RecordBatch, String> {
        let chunk_ids: Vec<u64> = chunks.iter().map(|c| c.chunk_id).collect();
        let article_ids: Vec<u32> = chunks.iter().map(|c| c.article_id).collect();
        let titles: Vec<&str> = chunks.iter().map(|c| c.article_title.as_str()).collect();
        let sections: Vec<&str> = chunks.iter().map(|c| c.section_path.as_str()).collect();
        let strata: Vec<u8> = chunks.iter().map(|c| c.stratum).collect();
        let texts: Vec<&str> = chunks.iter().map(|c| c.text.as_str()).collect();

        let vector_entries: Vec<Option<Vec<Option<f32>>>> = chunks
            .iter()
            .map(|c| {
                let mut v = c.vector.clone();
                if v.len() < EMBEDDING_DIM {
                    v.resize(EMBEDDING_DIM, 0.0);
                } else if v.len() > EMBEDDING_DIM {
                    v.truncate(EMBEDDING_DIM);
                }
                Some(v.into_iter().map(Some).collect())
            })
            .collect();

        let chunk_id_arr: ArrayRef = Arc::new(UInt64Array::from(chunk_ids));
        let article_id_arr: ArrayRef = Arc::new(UInt32Array::from(article_ids));
        let title_arr: ArrayRef = Arc::new(StringArray::from(titles));
        let section_arr: ArrayRef = Arc::new(StringArray::from(sections));
        let stratum_arr: ArrayRef = Arc::new(UInt8Array::from(strata));
        let text_arr: ArrayRef = Arc::new(StringArray::from(texts));
        let vector_arr: ArrayRef = Arc::new(FixedSizeListArray::from_iter_primitive::<Float32Type, _, _>(
            vector_entries,
            EMBEDDING_DIM as i32,
        ));

        RecordBatch::try_new(
            Self::schema(),
            vec![
                chunk_id_arr,
                article_id_arr,
                title_arr,
                section_arr,
                stratum_arr,
                text_arr,
                vector_arr,
            ],
        )
        .map_err(|e| format!("Failed constructing RecordBatch: {}", e))
    }

    /// Insert or append a slice of chunks into the `chunks` LanceDB table.
    pub async fn insert_chunks(&self, chunks: &[WikiChunkRecord]) -> Result<usize, String> {
        if chunks.is_empty() {
            return Ok(0);
        }

        let db = self.connect().await?;
        let batch = self.chunks_to_batch(chunks)?;
        let table_names = db
            .table_names()
            .execute()
            .await
            .map_err(|e| format!("Failed listing LanceDB tables: {}", e))?;

        if table_names.iter().any(|name| name == TABLE_NAME) {
            let table = db
                .open_table(TABLE_NAME)
                .execute()
                .await
                .map_err(|e| format!("Failed opening {} table: {}", TABLE_NAME, e))?;
            table
                .add(batch)
                .execute()
                .await
                .map_err(|e| format!("Failed adding batch to table: {}", e))?;
        } else {
            db.create_table(TABLE_NAME, batch)
                .execute()
                .await
                .map_err(|e| format!("Failed creating {} table: {}", TABLE_NAME, e))?;
        }

        Ok(chunks.len())
    }

    /// After bulk ingestion: compact the many small append fragments, then build the keyword and id
    /// indexes, and an IVF-SQ (8-bit
    /// scalar quantised) ANN index over `vector`. Small tables (< `MIN_ROWS_FOR_ANN`) stay on exact
    /// search, which is faster at that size and cannot train IVF centroids anyway.
    /// Returns the row count.
    pub async fn finalize(&self) -> Result<usize, String> {
        use lancedb::index::{vector::IvfSqIndexBuilder, Index};
        use lancedb::table::OptimizeAction;

        let db = self.connect().await?;
        let table = db
            .open_table(TABLE_NAME)
            .execute()
            .await
            .map_err(|e| format!("Failed opening {} table: {}", TABLE_NAME, e))?;
        table
            .optimize(OptimizeAction::All)
            .await
            .map_err(|e| format!("Failed compacting table: {}", e))?;
        let rows = table.count_rows(None).await.map_err(|e| format!("Failed counting rows: {}", e))?;
        if rows >= MIN_ROWS_FOR_ANN {
            table
                .create_index(&["vector"], Index::IvfSq(IvfSqIndexBuilder::default()))
                .replace(true)
                .execute()
                .await
                .map_err(|e| format!("Failed building vector index: {}", e))?;
        }
        Self::build_search_indexes(&table).await?;
        Ok(rows)
    }

    /// Build whichever keyword and id indexes `table` lacks. Libraries made before keyword search
    /// moved here have none; building them takes a few seconds for 300,000 passages.
    async fn build_search_indexes(table: &lancedb::Table) -> Result<(), String> {
        use lancedb::index::{scalar::FtsIndexBuilder, Index};

        let have = table.list_indices().await.map_err(|e| format!("Failed listing indexes: {}", e))?;
        let missing = |c: &str| !have.iter().any(|i| i.columns == [c]);
        // English words by their stem, without "the", "of" and the like.
        let text = TEXT_COLUMNS.iter().map(|(c, _)| (*c, Index::FTS(FtsIndexBuilder::default())));
        let ids = ID_COLUMNS.iter().map(|c| (*c, Index::BTree(Default::default())));
        for (column, index) in text.chain(ids).filter(|(c, _)| missing(c)) {
            table
                .create_index(&[column], index)
                .execute()
                .await
                .map_err(|e| format!("Failed building the {} index: {}", column, e))?;
        }
        Ok(())
    }

    /// Make the library searchable: open it, build any index it lacks, and open its titles
    /// (`titles.sqlite` in `dir`), rebuilding them if they belong to another build.
    ///
    /// Fails only if the passages can't be read. When an index can't be saved (a full disk, a
    /// read-only folder), the library works without it and the next start tries again.
    pub async fn prepare(&self, dir: &Path) -> Result<Prepared, String> {
        let passages = self.passage_count().await?;
        let table = self.table().await?.ok_or("It has no passages.")?;
        let started = std::time::Instant::now();
        let mut complete = true;
        if let Err(e) = Self::build_search_indexes(table).await {
            log::warn!("[Library] keyword search isn't ready: {}", e);
            complete = false;
        }
        let titles = match Titles::open(dir, passages) {
            Some(t) => t,
            None => {
                let saved = match TitlesBuilder::new(dir) {
                    Ok(out) => Self::build_titles(table, out, passages).await,
                    Err(e) => Err(e),
                };
                match saved {
                    Ok(t) => t,
                    Err(e) => {
                        log::warn!("[Library] keeping titles in memory: {}", e);
                        complete = false;
                        Self::build_titles(table, TitlesBuilder::in_memory()?, passages).await?
                    }
                }
            }
        };
        log::info!("[Library] {} passages ready in {:?}", passages, started.elapsed());
        Ok(Prepared { titles, passages, complete })
    }

    /// How many passages the library holds; an error if it can't be opened or has none.
    pub async fn passage_count(&self) -> Result<u64, String> {
        let table = self.table().await?.ok_or("It has no passages.")?;
        table.count_rows(None).await.map(|n| n as u64).map_err(|e| format!("Failed counting rows: {}", e))
    }

    async fn build_titles(table: &lancedb::Table, mut out: TitlesBuilder, passages: u64) -> Result<Titles, String> {
        let mut rows = table
            .query()
            .select(Select::columns(&["article_id", "article_title"]))
            .execute()
            .await
            .map_err(|e| format!("Failed reading titles: {}", e))?;
        while let Some(batch) = rows.try_next().await.map_err(|e| format!("Failed reading titles: {}", e))? {
            let (ids, titles) = (column::<UInt32Array>(&batch, "article_id")?, column::<StringArray>(&batch, "article_title")?);
            for i in 0..batch.num_rows() {
                out.add(ids.value(i), titles.value(i))?;
            }
        }
        out.finish(passages)
    }

    /// Keyword search (BM25 over title, section and text together), best first. `articles`: look
    /// inside these only.
    pub async fn search_text(&self, query: &str, top_k: usize, articles: Option<&[u32]>) -> Result<Vec<Passage>, String> {
        use lancedb::index::scalar::{CombinedFieldsQuery, FullTextSearchQuery};

        // Plain words: nothing in a question is query syntax.
        let words = plain_words(query).join(" ");
        if words.is_empty() || articles.is_some_and(|a| a.is_empty()) {
            return Ok(Vec::new());
        }
        let Some(table) = self.table().await? else { return Ok(Vec::new()) };
        let (columns, weights) = TEXT_COLUMNS.iter().map(|(c, w)| (c.to_string(), *w)).unzip();
        let fields = CombinedFieldsQuery::try_new(words, columns)
            .and_then(|q| q.try_with_boosts(weights))
            .map_err(|e| format!("Keyword query error: {}", e))?;
        let mut q = table.query().full_text_search(FullTextSearchQuery::new_query(fields.into())).limit(top_k.max(1));
        if let Some(ids) = articles {
            q = q.only_if(one_of("article_id", ids));
        }
        let mut found = passages(q, &["_score"]).await?;
        found.sort_by(|a, b| b.1.total_cmp(&a.1));
        Ok(found.into_iter().map(|(p, _)| p).collect())
    }

    /// The passages with these ids, in no particular order.
    pub async fn passages_by_id(&self, chunk_ids: &[u64]) -> Result<Vec<Passage>, String> {
        if chunk_ids.is_empty() {
            return Ok(Vec::new());
        }
        let Some(table) = self.table().await? else { return Ok(Vec::new()) };
        let found = passages(table.query().only_if(one_of("chunk_id", chunk_ids)), &[]).await?;
        Ok(found.into_iter().map(|(p, _)| p).collect())
    }

    /// Every passage of an article, in reading order.
    pub async fn article(&self, article_id: u32) -> Result<Vec<Passage>, String> {
        let Some(table) = self.table().await? else { return Ok(Vec::new()) };
        let mut found: Vec<Passage> =
            passages(table.query().only_if(one_of("article_id", &[article_id])), &[]).await?.into_iter().map(|(p, _)| p).collect();
        found.sort_by_key(|p| p.chunk_id);
        Ok(found)
    }

    /// Nearest-neighbour search with the app's default settings ([`KnnMode::default`]).
    /// Returns (chunk_id, similarity) sorted descending by similarity.
    pub async fn search_knn(&self, query_vector: &[f32], top_k: usize) -> Result<Vec<(u64, f32)>, String> {
        self.search_knn_with(query_vector, top_k, KnnMode::default()).await
    }

    /// Nearest-neighbour search with explicit index settings (exact, or ANN with given probes).
    pub async fn search_knn_with(&self, query_vector: &[f32], top_k: usize, mode: KnnMode) -> Result<Vec<(u64, f32)>, String> {
        self.knn(query_vector, top_k, mode, None).await
    }

    /// Nearest neighbours within some articles only: exact, as there are few rows to compare.
    pub async fn search_knn_in(&self, query_vector: &[f32], top_k: usize, articles: &[u32]) -> Result<Vec<(u64, f32)>, String> {
        if articles.is_empty() {
            return Ok(Vec::new());
        }
        let ids: Vec<String> = articles.iter().map(u32::to_string).collect();
        self.knn(query_vector, top_k, KnnMode::Exact, Some(format!("article_id IN ({})", ids.join(", ")))).await
    }

    async fn knn(&self, query_vector: &[f32], top_k: usize, mode: KnnMode, filter: Option<String>) -> Result<Vec<(u64, f32)>, String> {
        if query_vector.is_empty() {
            return Ok(Vec::new());
        }

        let Some(table) = self.table().await? else { return Ok(Vec::new()) };

        let mut q_vec = query_vector.to_vec();
        if q_vec.len() < EMBEDDING_DIM {
            q_vec.resize(EMBEDDING_DIM, 0.0);
        } else if q_vec.len() > EMBEDDING_DIM {
            q_vec.truncate(EMBEDDING_DIM);
        }

        let mut query = table
            .query()
            .limit(top_k.max(1))
            .nearest_to(q_vec)
            .map_err(|e| format!("Vector query setup error: {}", e))?;
        if let Some(f) = filter {
            query = query.only_if(f);
        }
        query = match mode {
            KnnMode::Exact => query.bypass_vector_index(),
            KnnMode::Ann { nprobes, refine_factor } => {
                let q = query.nprobes(nprobes).map_err(|e| format!("Vector query setup error: {}", e))?;
                if refine_factor > 0 { q.refine_factor(refine_factor) } else { q }
            }
        };
        let batches = run(query).await?;

        let mut results = Vec::new();

        for batch in batches {
            let chunk_id_col = batch
                .column_by_name("chunk_id")
                .ok_or_else(|| "Missing chunk_id column in results".to_string())?
                .as_any()
                .downcast_ref::<UInt64Array>()
                .ok_or_else(|| "Failed downcasting chunk_id column".to_string())?;

            let dist_col = batch
                .column_by_name("_distance")
                .and_then(|c| c.as_any().downcast_ref::<arrow_array::Float32Array>());

            for i in 0..batch.num_rows() {
                let cid = chunk_id_col.value(i);
                let dist = dist_col.map(|d| d.value(i)).unwrap_or(0.0);
                // Invert L2 / cosine distance to similarity bounded [0, 1]
                let similarity = 1.0 / (1.0 + dist.max(0.0));
                results.push((cid, similarity));
            }
        }

        results.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        Ok(results)
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }
}

fn one_of<T: ToString>(column: &str, ids: &[T]) -> String {
    format!("{} IN ({})", column, ids.iter().map(T::to_string).collect::<Vec<_>>().join(", "))
}

fn column<'a, T: 'static>(batch: &'a RecordBatch, name: &str) -> Result<&'a T, String> {
    batch.column_by_name(name).and_then(|c| c.as_any().downcast_ref()).ok_or_else(|| format!("The library has no {} column.", name))
}

/// Run `query` for whole passages (without vectors), with their score if `extra` asks for it.
async fn passages(query: lancedb::query::Query, extra: &[&str]) -> Result<Vec<(Passage, f32)>, String> {
    const COLUMNS: [&str; 6] = ["chunk_id", "article_id", "article_title", "section_path", "stratum", "text"];
    let columns: Vec<&str> = COLUMNS.iter().chain(extra).copied().collect();
    let batches = run(query.select(Select::columns(&columns))).await?;
    let mut out = Vec::new();
    for b in &batches {
        let (ids, articles) = (column::<UInt64Array>(b, "chunk_id")?, column::<UInt32Array>(b, "article_id")?);
        let (titles, sections) = (column::<StringArray>(b, "article_title")?, column::<StringArray>(b, "section_path")?);
        let (strata, texts) = (column::<UInt8Array>(b, "stratum")?, column::<StringArray>(b, "text")?);
        let scores = column::<arrow_array::Float32Array>(b, "_score").ok();
        for i in 0..b.num_rows() {
            let passage = Passage {
                chunk_id: ids.value(i),
                article_id: articles.value(i),
                article_title: titles.value(i).into(),
                section_path: clean_heading(sections.value(i)),
                stratum: strata.value(i),
                text: texts.value(i).into(),
            };
            out.push((passage, scores.map(|s| s.value(i)).unwrap_or(0.0)));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn test_lance_vector_insert_and_knn() {
        let dir = tempdir().unwrap();
        let storage = LanceStorage::new(dir.path().to_path_buf());

        let mut v1 = vec![0.0f32; 256];
        v1[0] = 1.0;

        let mut v2 = vec![0.0f32; 256];
        v2[1] = 1.0;

        let chunks = vec![
            WikiChunkRecord {
                chunk_id: 2000001,
                article_id: 101,
                article_title: "Quantum computing".to_string(),
                section_path: "Qubits > Superconducting".to_string(),
                stratum: 0,
                text: "Superconducting qubits utilize Josephson junctions.".to_string(),
                vector: v1.clone(),
            },
            WikiChunkRecord {
                chunk_id: 2000002,
                article_id: 102,
                article_title: "General relativity".to_string(),
                section_path: "Spacetime curvature".to_string(),
                stratum: 0,
                text: "Curvature is related to energy-momentum via Einstein field equations.".to_string(),
                vector: v2.clone(),
            },
        ];

        let count = storage.insert_chunks(&chunks).await.unwrap();
        assert_eq!(count, 2);

        // 1. KNN search for vector close to v1
        let results = storage.search_knn(&v1, 5).await.unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].0, 2000001); // Top match is Quantum computing
        assert!(results[0].1 > results[1].1); // Higher similarity for closer vector

        // 2. Hydrate chunk by ID
        let hydrated = storage.passages_by_id(&[2000001, 2000002]).await.unwrap();
        assert_eq!(hydrated.len(), 2);
        assert!(hydrated.iter().any(|c| c.article_title == "Quantum computing"));
        assert!(hydrated.iter().any(|c| c.article_title == "General relativity"));
    }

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

    async fn library(articles: &[(&str, &str, &str)]) -> (tempfile::TempDir, LanceStorage, Titles) {
        let dir = tempdir().unwrap();
        let storage = LanceStorage::new(dir.path().join("corpus.lance"));
        let chunks: Vec<WikiChunkRecord> = articles
            .iter()
            .enumerate()
            .flat_map(|(a, (title, section, text))| {
                (0..2).rev().map(move |p| WikiChunkRecord {
                    chunk_id: (a * 10_000 + p) as u64,
                    article_id: a as u32,
                    article_title: title.to_string(),
                    section_path: section.to_string(),
                    stratum: 0,
                    text: format!("{} Passage {}.", text, p),
                    vector: vec![0.1; 256],
                })
            })
            .collect();
        // As an older library: passages only, with no index.
        storage.insert_chunks(&chunks).await.unwrap();
        let Prepared { titles, passages, complete } = storage.prepare(dir.path()).await.unwrap();
        assert!(complete && passages == chunks.len() as u64);
        (dir, storage, titles)
    }

    #[tokio::test]
    async fn keyword_search_weighs_titles_and_reads_sections() {
        let (_d, s, titles) = library(&[
            ("Fast ion conductor", "Applications", "In solid-state battery applications, these replace liquid electrolytes."),
            ("Solid-state battery", "Failure mechanisms > Dendrite growth", "Dendrite penetration across ceramic separators."),
            ("James Webb Space Telescope", "Instruments > NIRCam", "The camera also serves as the wavefront sensor."),
        ])
        .await;
        let top = |hits: Vec<Passage>| hits[0].article_title.clone();
        assert_eq!(top(s.search_text("NIRCam wavefront", 5, None).await.unwrap()), "James Webb Space Telescope");
        assert_eq!(top(s.search_text("Solid-state battery", 5, None).await.unwrap()), "Solid-state battery");
        // By its stem: the text says "separators", "ceramic".
        assert_eq!(top(s.search_text("what does a separator do?", 5, None).await.unwrap()), "Solid-state battery");
        // A question is words, not query syntax.
        for q in ["battery AND NOT dendrite", "battery title:(", "\"battery", "-40 battery"] {
            assert!(!s.search_text(q, 5, None).await.unwrap().is_empty(), "{}", q);
        }
        for q in ["?!", "", "the of"] {
            assert!(s.search_text(q, 5, None).await.unwrap().is_empty(), "{}", q);
        }
        let only = s.search_text("battery telescope", 10, Some(&[0])).await.unwrap();
        assert!(only.len() == 2 && only.iter().all(|h| h.article_id == 0));
        assert!(s.search_text("battery", 10, Some(&[])).await.unwrap().is_empty());
        // A whole article, in reading order.
        let id = titles.article_id("solid-state battery").unwrap().unwrap();
        assert_eq!(s.article(id).await.unwrap().iter().map(|p| p.chunk_id).collect::<Vec<_>>(), [10_000, 10_001]);
    }

    /// As when one test, or one window of the app, opens the library and another goes on using it.
    #[test]
    fn a_library_outlives_the_runtime_that_first_used_it() {
        let on_its_own_runtime = || tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let (_d, s, _t) = on_its_own_runtime().block_on(library(&[("Ice", "", "Water freezes."), ("Rome", "", "A city.")]));
        for _ in 0..3 {
            let found = on_its_own_runtime().block_on(async {
                let search = async { (s.search_text("water", 5, None).await.unwrap().len(), s.search_knn(&[0.1; 256], 4).await.unwrap().len()) };
                tokio::time::timeout(std::time::Duration::from_secs(20), search).await
            });
            assert_eq!(found.expect("search hung"), (2, 4));
        }
    }

    #[tokio::test]
    async fn preparing_again_builds_nothing() {
        let (d, s, _t) = library(&[("Ice", "", "Water freezes.")]).await;
        let version = s.table().await.unwrap().unwrap().version().await.unwrap();
        let again = LanceStorage::new(d.path().join("corpus.lance"));
        again.prepare(d.path()).await.unwrap();
        assert_eq!(again.table().await.unwrap().unwrap().version().await.unwrap(), version);
    }

    #[tokio::test]
    async fn finalize_builds_ann_index_that_finds_exact_match() {
        let dir = tempdir().unwrap();
        let storage = LanceStorage::new(dir.path().join("corpus.lance"));
        // Deterministic pseudo-random unit vectors.
        let mut seed: u64 = 42;
        let mut next = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 33) as f32 / (1u64 << 31) as f32) - 0.5
        };
        let rows = MIN_ROWS_FOR_ANN + 2_000;
        let chunks: Vec<WikiChunkRecord> = (0..rows as u64)
            .map(|i| {
                let mut v: Vec<f32> = (0..EMBEDDING_DIM).map(|_| next()).collect();
                let n = v.iter().map(|x| x * x).sum::<f32>().sqrt();
                v.iter_mut().for_each(|x| *x /= n);
                WikiChunkRecord {
                    chunk_id: i,
                    article_id: i as u32,
                    article_title: format!("A{}", i),
                    section_path: String::new(),
                    stratum: 1,
                    text: String::new(),
                    vector: v,
                }
            })
            .collect();
        for part in chunks.chunks(4096) {
            storage.insert_chunks(part).await.unwrap();
        }
        assert_eq!(storage.finalize().await.unwrap(), rows);

        let db = storage.connect().await.unwrap();
        let table = db.open_table(TABLE_NAME).execute().await.unwrap();
        assert!(!table.list_indices().await.unwrap().is_empty(), "vector index was not built");

        let target = &chunks[1234];
        let hits = storage.search_knn(&target.vector, 5).await.unwrap();
        assert_eq!(hits.first().map(|h| h.0), Some(1234));
    }
}
