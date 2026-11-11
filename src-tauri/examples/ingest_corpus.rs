//! Corpus Ingestion Pipeline Runner (Blueprint B)
//! Indexes Wikipedia chunks into:
//! 1. LanceDB columnar vector storage (`data/corpus.lance`) with 256-dim embeddings.
//! 2. Tantivy BM25 inverted lexical index (`data/tantivy_index`) with field boosting.
//!
//! See [[stratified-corpus-storage]], [[lancedb-and-arrow-schema]], and [[tantivy-bm25-lexical-index]].

use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use std::time::Instant;

use research_studio_lib::storage::lance::{LanceStorage, WikiChunkRecord};
use research_studio_lib::storage::tantivy::TantivySearcher;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let mut input_path = PathBuf::from("data/sample_corpus.json");
    let mut lance_path = PathBuf::from("data/corpus.lance");
    let mut tantivy_path = PathBuf::from("data/tantivy_index");

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--input" => {
                if i + 1 < args.len() {
                    input_path = PathBuf::from(&args[i + 1]);
                    i += 1;
                }
            }
            "--lance-dir" => {
                if i + 1 < args.len() {
                    lance_path = PathBuf::from(&args[i + 1]);
                    i += 1;
                }
            }
            "--tantivy-dir" => {
                if i + 1 < args.len() {
                    tantivy_path = PathBuf::from(&args[i + 1]);
                    i += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }

    println!("======================================================================");
    println!("Corpus Ingestion Pipeline (Stage 1: Core Storage)");
    println!("======================================================================");
    println!("Input JSON:    {:?}", input_path);
    println!("LanceDB Dir:   {:?}", lance_path);
    println!("Tantivy Dir:   {:?}", tantivy_path);

    if !input_path.exists() {
        eprintln!("Error: Input file {:?} does not exist.", input_path);
        std::process::exit(1);
    }

    println!("\nLoading chunks from JSON...");
    let file = File::open(&input_path)?;
    let reader = BufReader::new(file);
    let chunks: Vec<WikiChunkRecord> = serde_json::from_reader(reader)?;
    println!("Loaded {} chunks to ingest.", chunks.len());

    // 1. Index into Tantivy
    println!("\n1. Indexing into Tantivy BM25 inverted index...");
    let start_tantivy = Instant::now();
    let tantivy_searcher = TantivySearcher::open_or_create(&tantivy_path)
        .map_err(|e| format!("Tantivy init error: {}", e))?;
    let tantivy_count = tantivy_searcher
        .index_chunks(&chunks)
        .map_err(|e| format!("Tantivy indexing error: {}", e))?;
    let tantivy_dur = start_tantivy.elapsed();
    println!("Tantivy indexed {} chunks in {:.2?}", tantivy_count, tantivy_dur);

    // 2. Index into LanceDB
    println!("\n2. Writing to LanceDB columnar vector storage...");
    let start_lance = Instant::now();
    let lance_storage = LanceStorage::new(lance_path.clone());
    let lance_count = lance_storage
        .insert_chunks(&chunks)
        .await
        .map_err(|e| format!("LanceDB insertion error: {}", e))?;
    let lance_dur = start_lance.elapsed();
    println!("LanceDB indexed {} chunks in {:.2?}", lance_count, lance_dur);

    println!("\nIngestion successfully completed!");
    println!("- Tantivy Index: {:?}", tantivy_path);
    println!("- LanceDB Table: {:?}", lance_path);

    Ok(())
}
