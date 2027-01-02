//! Show each retrieval stage for one question:
//! `cargo run --release --example explain_query -- "question"`.
use alexandria_lib::retrieval::encoders;

#[tokio::main]
async fn main() {
    let q = std::env::args().nth(1).expect("question");
    let library = alexandria_lib::library::active().expect("no library installed");
    let passages = &library.passages;

    println!("-- BM25 top 8");
    for h in passages.search_text(&q, 8, None).await.unwrap() {
        println!("  {} :: {}", h.article_title, h.section_path);
    }
    println!("-- Dense top 8");
    let v = encoders::embed_query(&q).unwrap();
    for (id, sim) in passages.search_knn(&v, 8).await.unwrap() {
        for h in passages.passages_by_id(&[id]).await.unwrap() {
            println!("  {:>7.3}  {} :: {}", sim, h.article_title, h.section_path);
        }
    }
    println!("-- Final (fused + reranked) top 5");
    for h in alexandria_lib::retrieval::execute_hybrid_search(&q, 5, &[], false).await.unwrap() {
        println!("  {:>7.3}  {} :: {}  | {}", h.rrf_score, h.article_title, h.section_path, h.text.chars().take(90).collect::<String>());
    }
}
