//! Show each retrieval stage for one question:
//! `cargo run --release --example explain_query -- "question"`.
use alexandria_lib::retrieval::encoders;
use alexandria_lib::storage::{lance::LanceStorage, tantivy::TantivySearcher};

#[tokio::main]
async fn main() {
    let q = std::env::args().nth(1).expect("question");
    let dir = alexandria_lib::library::active().expect("no library installed").dir.clone();
    let tv = TantivySearcher::open_or_create(dir.join("tantivy_index")).unwrap();
    let title_of = |id: u64| tv.get_chunk_by_id(id).ok().flatten().map(|h| format!("{} :: {}", h.article_title, h.section_path)).unwrap_or_default();

    println!("-- BM25 top 8");
    for h in tv.search_bm25(&q, 8).unwrap() {
        println!("  {:>7.2}  {} :: {}", h.bm25_score, h.article_title, h.section_path);
    }
    println!("-- Dense top 8");
    let v = encoders::embed_query(&q).unwrap();
    for (id, sim) in LanceStorage::new(dir.join("corpus.lance")).search_knn(&v, 8).await.unwrap() {
        println!("  {:>7.3}  {}", sim, title_of(id));
    }
    println!("-- Final (fused + reranked) top 5");
    for h in alexandria_lib::retrieval::execute_hybrid_search(&q, 5, &[], false).await.unwrap() {
        println!("  {:>7.3}  {} :: {}  | {}", h.rrf_score, h.article_title, h.section_path, h.text.chars().take(90).collect::<String>());
    }
}
