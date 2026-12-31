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
use lancedb::query::{ExecutableQuery, QueryBase};
use lancedb::connect;

pub const EMBEDDING_DIM: usize = 256;
pub const TABLE_NAME: &str = "chunks";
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

    /// After bulk ingestion: compact the many small append fragments, then build an IVF-SQ (8-bit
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
        Ok(rows)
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
        let batches: Vec<RecordBatch> = query
            .execute()
            .await
            .map_err(|e| format!("Vector search error: {}", e))?
            .try_collect::<Vec<_>>()
            .await
            .map_err(|e| format!("Batch collection error: {}", e))?;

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

    /// Retrieve full chunk records by a list of chunk IDs.
    pub async fn get_chunks_by_ids(&self, chunk_ids: &[u64]) -> Result<Vec<WikiChunkRecord>, String> {
        if chunk_ids.is_empty() {
            return Ok(Vec::new());
        }

        let Some(table) = self.table().await? else { return Ok(Vec::new()) };

        let id_list = chunk_ids
            .iter()
            .map(|id| id.to_string())
            .collect::<Vec<_>>()
            .join(", ");
        let filter_expr = format!("chunk_id IN ({})", id_list);

        let batches: Vec<RecordBatch> = table
            .query()
            .only_if(filter_expr)
            .execute()
            .await
            .map_err(|e| format!("Filter query error: {}", e))?
            .try_collect::<Vec<_>>()
            .await
            .map_err(|e| format!("Batch collection error: {}", e))?;

        let mut records = Vec::new();
        for batch in batches {
            let chunk_id_col = batch
                .column_by_name("chunk_id")
                .ok_or_else(|| "Missing chunk_id column".to_string())?
                .as_any()
                .downcast_ref::<UInt64Array>()
                .ok_or_else(|| "Failed downcasting chunk_id column".to_string())?;

            let article_id_col = batch
                .column_by_name("article_id")
                .ok_or_else(|| "Missing article_id column".to_string())?
                .as_any()
                .downcast_ref::<UInt32Array>()
                .ok_or_else(|| "Failed downcasting article_id column".to_string())?;

            let title_col = batch
                .column_by_name("article_title")
                .ok_or_else(|| "Missing article_title column".to_string())?
                .as_any()
                .downcast_ref::<StringArray>()
                .ok_or_else(|| "Failed downcasting article_title column".to_string())?;

            let section_col = batch
                .column_by_name("section_path")
                .ok_or_else(|| "Missing section_path column".to_string())?
                .as_any()
                .downcast_ref::<StringArray>()
                .ok_or_else(|| "Failed downcasting section_path column".to_string())?;

            let stratum_col = batch
                .column_by_name("stratum")
                .ok_or_else(|| "Missing stratum column".to_string())?
                .as_any()
                .downcast_ref::<UInt8Array>()
                .ok_or_else(|| "Failed downcasting stratum column".to_string())?;

            let text_col = batch
                .column_by_name("text")
                .ok_or_else(|| "Missing text column".to_string())?
                .as_any()
                .downcast_ref::<StringArray>()
                .ok_or_else(|| "Failed downcasting text column".to_string())?;

            for i in 0..batch.num_rows() {
                records.push(WikiChunkRecord {
                    chunk_id: chunk_id_col.value(i),
                    article_id: article_id_col.value(i),
                    article_title: title_col.value(i).to_string(),
                    section_path: section_col.value(i).to_string(),
                    stratum: stratum_col.value(i),
                    text: text_col.value(i).to_string(),
                    vector: Vec::new(), // Vectors omitted when hydrating text
                });
            }
        }

        Ok(records)
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }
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
        let hydrated = storage.get_chunks_by_ids(&[2000001, 2000002]).await.unwrap();
        assert_eq!(hydrated.len(), 2);
        assert!(hydrated.iter().any(|c| c.article_title == "Quantum computing"));
        assert!(hydrated.iter().any(|c| c.article_title == "General relativity"));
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
