//! Latency of one full hybrid search: `cargo run --release --example time_query -- "question"`.
use std::time::Instant;
#[tokio::main]
async fn main() {
    let q = std::env::args().nth(1).unwrap_or_else(|| "why do rechargeable cells with ceramic electrolytes short out".into());
    alexandria_lib::retrieval::execute_hybrid_search("warm up", 5, &[], false).await.unwrap();
    for _ in 0..3 {
        let t = Instant::now();
        let hits = alexandria_lib::retrieval::execute_hybrid_search(&q, 5, &[], false).await.unwrap();
        println!("{:>8.0?}  top: {} ({:.3})", t.elapsed(), hits[0].article_title, hits[0].rrf_score);
    }
}
