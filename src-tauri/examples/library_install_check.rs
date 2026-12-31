//! End-to-end check of first-run library install, then a search of the result.
//! - Download: `ALEXANDRIA_DATA_DIR=<empty dir> ALEXANDRIA_LIBRARY_URL=<url>`: pauses part-way, resumes.
//! - Bundled (alpha builds): `ALEXANDRIA_DATA_DIR=<empty dir> ALEXANDRIA_LIBRARY_ARCHIVE=<app>/Contents/Resources/library/vital-en-v1.tar`.
//! `cargo run --release --example library_install_check`
use alexandria_lib::library;
use std::time::Duration;

#[tokio::main]
async fn main() {
    let dir = alexandria_lib::storage::resolve_data_dir();
    assert!(library::installed(&dir).is_empty(), "start from a data dir without a library");
    let lib = &library::DEFAULT_LIBRARY;

    if let Some(bundled) = library::bundled_archive(lib) {
        // Alpha builds: install from the archive inside the app, no download.
        println!("installing from bundled archive {:?}", bundled);
        let t = std::time::Instant::now();
        library::install(lib).await.expect("install");
        println!("verified + installed in {:.1?}", t.elapsed());
        return check_installed(&dir).await;
    }

    // 1. Start, then pause once ~30% is down.
    let task = tokio::spawn(library::install(lib));
    loop {
        let p = library::progress();
        if p.stage == "downloading" && p.bytes_done > lib.size * 3 / 10 {
            library::cancel();
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let first = task.await.unwrap();
    let part = dir.join("downloads").join(format!("{}.tar.part", lib.id));
    let partial = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    println!("paused: {:?}; partial file {} of {} bytes", first.err(), partial, lib.size);
    assert!(partial > 0 && partial < lib.size);

    // 2. Resume to completion.
    let t = std::time::Instant::now();
    library::install(lib).await.expect("install");
    println!("resumed + verified + installed in {:.1?}", t.elapsed());
    check_installed(&dir).await;
}

async fn check_installed(dir: &std::path::Path) {
    let lib = library::active().expect("library opens");
    assert!(!dir.join("downloads").exists(), "temporary files left behind");
    let info = lib.info.clone().unwrap();
    println!("installed: {} ({} passages)", info.title, info.passage_count);

    // 3. It works.
    let hits = alexandria_lib::retrieval::execute_hybrid_search("giant sea waves caused by undersea earthquakes", 3, &[], false).await.unwrap();
    println!("search top: {} :: {}", hits[0].article_title, hits[0].section_path);
    let a = library::attribution_for("Black hole").expect("attribution");
    println!("attribution: revision {} {}", a.revision_id, a.source_url);
}
