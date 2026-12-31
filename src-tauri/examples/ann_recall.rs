//! Recall of the IVF-SQ index against exact search, and its latency, over real questions:
//! `cargo run --release --example ann_recall`.
use std::time::Instant;
use alexandria_lib::retrieval::encoders;
use alexandria_lib::storage::lance::{KnnMode, LanceStorage};

const QUESTIONS: &[&str] = &[
    "why do continents slowly drift apart over millions of years",
    "how do green plants turn sunlight into sugar",
    "what caused the fall of the Western Roman Empire",
    "who painted the ceiling of the Sistine Chapel",
    "how does a vaccine train the immune system",
    "the mould-derived drug that first cured bacterial infections",
    "giant sea waves caused by undersea earthquakes",
    "what is inside a black hole",
    "how did the printing press change Europe",
    "causes of inflation in an economy",
    "why is the sky blue",
    "how do airplanes stay in the air",
    "what was the Cold War",
    "how do muscles contract",
    "origin of the English language",
    "what makes a prime number special",
];

#[tokio::main]
async fn main() {
    let lance = LanceStorage::new(alexandria_lib::library::active().expect("no library installed").dir.join("corpus.lance"));
    let k = 30;
    let vecs: Vec<Vec<f32>> = QUESTIONS.iter().map(|q| encoders::embed_query(q).unwrap()).collect();
    let mut exact = Vec::new();
    let t = Instant::now();
    for v in &vecs {
        exact.push(lance.search_knn_with(v, k, KnnMode::Exact).await.unwrap().into_iter().map(|h| h.0).collect::<Vec<_>>());
    }
    println!("exact                  : {:>6.1} ms/query", t.elapsed().as_secs_f64() * 1000.0 / vecs.len() as f64);
    for (nprobes, refine) in [(20, 0), (20, 4), (50, 0), (50, 4), (100, 4), (200, 4)] {
        let t = Instant::now();
        let mut hit = 0usize;
        for (v, ex) in vecs.iter().zip(&exact) {
            let got: Vec<u64> = lance.search_knn_with(v, k, KnnMode::Ann { nprobes, refine_factor: refine }).await.unwrap().into_iter().map(|h| h.0).collect();
            hit += ex.iter().filter(|id| got.contains(id)).count();
        }
        println!("nprobes {:>3} refine {:>2}: {:>6.1} ms/query  recall@{} {:.1}%", nprobes, refine,
            t.elapsed().as_secs_f64() * 1000.0 / vecs.len() as f64, k, 100.0 * hit as f64 / (k * vecs.len()) as f64);
    }
}
