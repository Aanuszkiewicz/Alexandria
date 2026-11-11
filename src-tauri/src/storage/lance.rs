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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WikiChunkRecord {
    pub chunk_id: u64,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8, // 0 = Stratum A (Deep), 1 = Stratum B (Lead)
    pub text: String,
    pub vector: Vec<f32>, // 256-dimensional MRL embedding
}

pub struct LanceStorage {
    db_path: PathBuf,
}

impl LanceStorage {
    pub fn new(db_path: PathBuf) -> Self {
        Self { db_path }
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

    /// Perform Approximate Nearest Neighbor (ANN) vector search via 256-dim query embedding.
    /// Returns a list of (chunk_id, similarity_score) sorted descending by similarity.
    pub async fn search_knn(&self, query_vector: &[f32], top_k: usize) -> Result<Vec<(u64, f32)>, String> {
        if query_vector.is_empty() {
            return Ok(Vec::new());
        }

        let db = self.connect().await?;
        let table_names = db
            .table_names()
            .execute()
            .await
            .map_err(|e| format!("Failed listing LanceDB tables: {}", e))?;

        if !table_names.iter().any(|name| name == TABLE_NAME) {
            return Ok(Vec::new());
        }

        let table = db
            .open_table(TABLE_NAME)
            .execute()
            .await
            .map_err(|e| format!("Failed opening table: {}", e))?;

        let mut q_vec = query_vector.to_vec();
        if q_vec.len() < EMBEDDING_DIM {
            q_vec.resize(EMBEDDING_DIM, 0.0);
        } else if q_vec.len() > EMBEDDING_DIM {
            q_vec.truncate(EMBEDDING_DIM);
        }

        let batches: Vec<RecordBatch> = table
            .query()
            .limit(top_k.max(1))
            .nearest_to(q_vec)
            .map_err(|e| format!("Vector query setup error: {}", e))?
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

        let db = self.connect().await?;
        let table_names = db
            .table_names()
            .execute()
            .await
            .map_err(|e| format!("Failed listing tables: {}", e))?;

        if !table_names.iter().any(|name| name == TABLE_NAME) {
            return Ok(Vec::new());
        }

        let table = db
            .open_table(TABLE_NAME)
            .execute()
            .await
            .map_err(|e| format!("Failed opening table: {}", e))?;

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
}
