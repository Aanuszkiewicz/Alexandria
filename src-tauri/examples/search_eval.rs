//! Does search find the right passage? Runs the app's own keyword search and full search over
//! questions that were each written from one known passage
//! (`data/eval/matryoshka_questions.jsonl`, made by the `matryoshka_recall` example):
//!
//!   cargo run --release --example search_eval [-- --data-dir data] [--every N]
//!
//! Only the exact source passage counts as right, though another often answers the question too.
use std::time::Instant;

use alexandria_lib::{library, retrieval, storage};

fn report(name: &str, ranks: &[Option<usize>], mut ms: Vec<f64>) {
    let within = |n: usize| ranks.iter().flatten().filter(|r| **r <= n).count();
    let mrr: f64 = ranks.iter().flatten().filter(|r| **r <= 10).map(|r| 1.0 / *r as f64).sum::<f64>() / ranks.len() as f64;
    ms.sort_by(f64::total_cmp);
    println!(
        "{:<9} first {:>3}  in top 6 {:>3}  in top 30 {:>3}  of {}   MRR@10 {:.3}   median {:.0} ms, p95 {:.0} ms",
        name, within(1), within(6), within(30), ranks.len(), mrr, ms[ms.len() / 2], ms[ms.len() * 95 / 100]
    );
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
    std::env::set_var(storage::DATA_DIR_ENV, value("--data-dir").map(Into::into).unwrap_or_else(storage::dev_data_dir));
    let every: usize = value("--every").and_then(|n| n.parse().ok()).unwrap_or(1);

    let text = std::fs::read_to_string(storage::dev_data_dir().join("eval/matryoshka_questions.jsonl")).expect("the question file");
    let questions: Vec<(u64, String)> = text
        .lines()
        .step_by(every.max(1))
        .map(|l| serde_json::from_str::<serde_json::Value>(l).expect("bad question"))
        .map(|v| (v["chunk_id"].as_u64().unwrap(), v["question"].as_str().unwrap().to_string()))
        .collect();
    let t = Instant::now();
    let lib = library::active().expect("no library installed");
    println!("{}: {} passages, opened in {:.1?}", lib.title(), lib.passage_count, t.elapsed());
    retrieval::execute_hybrid_search("warm up", 6, &[], false).await.unwrap();

    let (mut keyword, mut full) = ((Vec::new(), Vec::new()), (Vec::new(), Vec::new()));
    for (target, q) in &questions {
        let t = Instant::now();
        let hits = lib.passages.search_text(q, 30, None).await.unwrap();
        keyword.1.push(t.elapsed().as_secs_f64() * 1e3);
        keyword.0.push(hits.iter().position(|h| h.chunk_id == *target).map(|p| p + 1));
        let t = Instant::now();
        let hits = retrieval::execute_hybrid_search(q, 6, &[], false).await.unwrap();
        full.1.push(t.elapsed().as_secs_f64() * 1e3);
        full.0.push(hits.iter().position(|h| h.chunk_id == *target).map(|p| p + 1));
    }
    report("keyword", &keyword.0, keyword.1);
    report("full", &full.0, full.1);
}
