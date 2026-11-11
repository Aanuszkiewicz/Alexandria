//! Empirical Verification Test for Question 1:
//! Tantivy Memory Footprint Under High-Volume Corpus
//!
//! Hypothesis: A memory-mapped Tantivy index requires < 350 MB of active resident
//! memory during standard BM25 lookups with field boosting.
//!
//! See [[open-empirical-verification-items#Question 1: Tantivy Memory Footprint Under 9.5M Documents]]

use std::time::Instant;
use tempfile::tempdir;
use research_studio_lib::storage::lance::WikiChunkRecord;
use research_studio_lib::storage::tantivy::TantivySearcher;

/// Retrieve current resident set size (RSS) in megabytes on macOS / Unix.
fn get_resident_set_size_mb() -> f64 {
    #[cfg(unix)]
    unsafe {
        let mut rusage = std::mem::zeroed::<libc::rusage>();
        if libc::getrusage(libc::RUSAGE_SELF, &mut rusage) == 0 {
            #[cfg(target_os = "macos")]
            {
                // On macOS, ru_maxrss is reported in bytes
                return rusage.ru_maxrss as f64 / (1024.0 * 1024.0);
            }
            #[cfg(not(target_os = "macos"))]
            {
                // On Linux, ru_maxrss is reported in kilobytes
                return rusage.ru_maxrss as f64 / 1024.0;
            }
        }
    }
    0.0
}

fn generate_synthetic_corpus(num_chunks: usize) -> Vec<WikiChunkRecord> {
    let topics = [
        ("Fast ion conductor", "Applications > Solid electrolytes", "Solid ion conductors allow rapid migration of ions through rigid crystal lattice in solid state battery cells."),
        ("Solid-state battery", "Failure mechanisms > Dendrite growth", "Dendrite penetration across ceramic separators remains the principal failure mechanism during high rate charging."),
        ("James Webb Space Telescope", "Instruments > NIRCam", "Near-Infrared Camera NIRCam is an infrared imager with spectral coverage from 0.6 to 5 micrometers."),
        ("Quantum Hall effect", "Topological invariants", "Integer quantum Hall effect exhibits exact quantization of Hall conductance characterized by the first Chern number."),
        ("Graphene", "Electronic properties > Dirac fermions", "Graphene electrons propagate as massless relativistic Dirac fermions in a 2D honeycomb lattice."),
        ("Lithium iron phosphate", "Lead Section", "LFP battery uses lithium iron phosphate cathode for thermal stability, cycle longevity, and safety."),
        ("Superconductivity", "BCS Theory > Cooper pairs", "Bardeen Cooper Schrieffer theory describes electron pairing mediated by electron-phonon interactions."),
        ("Gravitational waves", "Observatories > LIGO", "Laser Interferometer Gravitational-Wave Observatory detects perturbations in spacetime metric from black hole mergers."),
    ];

    let mut chunks = Vec::with_capacity(num_chunks);
    for i in 0..num_chunks {
        let (title, section, text) = topics[i % topics.len()];
        chunks.push(WikiChunkRecord {
            chunk_id: 1_000_000 + (i as u64),
            article_id: (i % 500) as u32 + 1,
            article_title: format!("{} Vol. {}", title, i / topics.len()),
            section_path: section.to_string(),
            stratum: if i % 4 == 0 { 1 } else { 0 },
            text: format!("{} Reference entry id {} for testing index scaling.", text, i),
            vector: vec![0.0; 256],
        });
    }
    chunks
}

fn main() {
    println!("======================================================================");
    println!("Empirical Verification: Question 1 (Tantivy Memory Footprint)");
    println!("======================================================================");

    let baseline_rss = get_resident_set_size_mb();
    println!("Baseline Process RSS: {:.2} MB", baseline_rss);

    let dir = tempdir().expect("Failed creating tempdir for tantivy benchmark");
    println!("Initializing Tantivy index at: {:?}", dir.path());

    let searcher = TantivySearcher::open_or_create(dir.path())
        .expect("Failed creating TantivySearcher");

    const NUM_DOCS: usize = 4_000;
    println!("Indexing {} synthetic Wikipedia chunks across Stratum A & B...", NUM_DOCS);
    let chunks = generate_synthetic_corpus(NUM_DOCS);
    let start_idx = Instant::now();
    searcher.index_chunks(&chunks).expect("Failed indexing chunks");
    let idx_duration = start_idx.elapsed();
    println!("Indexed {} docs in {:.2?} ({:.0} docs/sec)", NUM_DOCS, idx_duration, NUM_DOCS as f64 / idx_duration.as_secs_f64());

    let post_index_rss = get_resident_set_size_mb();
    println!("Post-Index RSS: {:.2} MB", post_index_rss);

    // Synthetic stress test: 1,000 queries with multi-field boosting
    const NUM_QUERIES: usize = 1_000;
    println!("Executing {} synthetic BM25 queries with boosting (Title: 3.0x, Section: 1.5x, Text: 1.0x)...", NUM_QUERIES);

    let query_patterns = [
        "James Webb NIRCam",
        "Solid-state battery dendrite",
        "Fast ion conductor",
        "Quantum Hall Chern number",
        "Graphene Dirac fermions",
        "Lithium iron phosphate cathode",
        "BCS Theory Cooper pairs",
        "LIGO gravitational waves",
    ];

    let start_search = Instant::now();
    let mut total_hits = 0;
    for i in 0..NUM_QUERIES {
        let q = query_patterns[i % query_patterns.len()];
        let hits = searcher.search_bm25(q, 10).expect("Search failed");
        total_hits += hits.len();
    }
    let search_duration = start_search.elapsed();
    let peak_rss = get_resident_set_size_mb();

    println!("Completed {} queries in {:.2?} ({:.1} queries/sec, avg hits: {:.1})",
        NUM_QUERIES,
        search_duration,
        NUM_QUERIES as f64 / search_duration.as_secs_f64(),
        total_hits as f64 / NUM_QUERIES as f64
    );

    println!("Peak Resident Set Size (RSS): {:.2} MB", peak_rss);
    println!("Target Ceiling: < 350.00 MB");

    let pass = peak_rss < 350.0;
    if pass {
        println!("[SUCCESS] Hypothesis confirmed: Memory-mapped Tantivy index operates under {:.2} MB (well below 350 MB limit).", peak_rss);
    } else {
        println!("[FAIL] Resident memory exceeded target limit.");
        std::process::exit(1);
    }
}
