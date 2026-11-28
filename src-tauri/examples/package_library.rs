//! Package a built library for distribution: one `.tar` the app downloads on first run.
//!
//! ```text
//! cargo run --release --example package_library -- \
//!     --raw ../data/ingest/vital_articles.raw.jsonl --out ../data/dist \
//!     [--data-dir ../data] [--id vital-en-v1]
//! ```
//!
//! Works on a staging copy (the live data dir is never modified):
//! 1. copies `corpus.lance`, `tantivy_index`, `corpus_manifest.json`;
//! 2. prunes LanceDB's superseded versions (~500 MB of dead fragments after compaction);
//! 3. checks passage counts agree across LanceDB, Tantivy and the manifest;
//! 4. adds what CC BY-SA 4.0 requires of a redistributed Wikipedia adaptation:
//!    per-article attribution (`attribution.tsv`: title, revision, source and history URLs),
//!    the licence notice (`LICENSE`), and a statement of changes (`README.md`, which is also the
//!    Hugging Face dataset card);
//! 5. writes `library.json`, tars everything, and records size + SHA-256.

use std::collections::BTreeSet;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};

use alexandria_lib::library::{LibraryInfo, LIBRARY_FORMAT};
use alexandria_lib::retrieval::encoders;
use alexandria_lib::storage::lance::{LanceStorage, TABLE_NAME};
use alexandria_lib::storage::tantivy::TantivySearcher;
use sha2::{Digest, Sha256};

struct Args {
    data_dir: PathBuf,
    raw: PathBuf,
    out: PathBuf,
    id: String,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args {
        data_dir: alexandria_lib::storage::dev_data_dir(),
        raw: PathBuf::new(),
        out: PathBuf::new(),
        id: "vital-en-v1".into(),
    };
    let mut it = std::env::args().skip(1);
    while let Some(a) = it.next() {
        let mut value = || it.next().ok_or_else(|| format!("{} needs a value", a));
        match a.as_str() {
            "--data-dir" => args.data_dir = PathBuf::from(value()?),
            "--raw" => args.raw = PathBuf::from(value()?),
            "--out" => args.out = PathBuf::from(value()?),
            "--id" => args.id = value()?,
            other => return Err(format!("Unknown argument: {}", other)),
        }
    }
    if args.raw.as_os_str().is_empty() || args.out.as_os_str().is_empty() {
        return Err("--raw and --out are required".into());
    }
    Ok(args)
}

fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let to = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &to)?;
        } else {
            std::fs::copy(entry.path(), &to)?;
        }
    }
    Ok(())
}

/// Percent-encode a Wikipedia title for a URL path/query (spaces become underscores).
fn wiki_encode(title: &str) -> String {
    let mut out = String::new();
    for b in title.replace(' ', "_").bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'_' | b'-' | b'.' | b'~' | b'(' | b')' | b',' | b':' | b'!' | b'*' | b'\'' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn tsv_field(s: &str) -> String {
    s.replace(['\t', '\n', '\r'], " ")
}

#[derive(serde::Deserialize)]
struct RawArticle {
    article_id: u64,
    article_title: String,
    revision_id: u64,
    level: Option<u8>,
    topic: Option<String>,
}

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("Error: {}", e);
        std::process::exit(1);
    }
}

async fn run() -> Result<(), String> {
    let args = parse_args()?;
    let stage = args.out.join(&args.id);
    if stage.exists() {
        std::fs::remove_dir_all(&stage).map_err(|e| e.to_string())?;
    }
    std::fs::create_dir_all(&stage).map_err(|e| e.to_string())?;

    // 1. Copy.
    println!("Copying library into {:?}...", stage);
    copy_dir(&args.data_dir.join("corpus.lance"), &stage.join("corpus.lance")).map_err(|e| e.to_string())?;
    copy_dir(&args.data_dir.join("tantivy_index"), &stage.join("tantivy_index")).map_err(|e| e.to_string())?;
    let manifest = encoders::read_manifest(&args.data_dir).ok_or("data dir has no corpus_manifest.json")?;
    encoders::write_manifest(&stage, &manifest)?;

    // 2. Prune superseded LanceDB versions. Safe: nothing else has the staging copy open.
    println!("Pruning old LanceDB versions...");
    {
        use lancedb::table::{Duration, OptimizeAction};
        let db = LanceStorage::new(stage.join("corpus.lance")).connect().await?;
        let table = db.open_table(TABLE_NAME).execute().await.map_err(|e| e.to_string())?;
        table
            .optimize(OptimizeAction::Prune {
                older_than: Some(Duration::zero()),
                delete_unverified: Some(true),
                error_if_tagged_old_versions: Some(false),
            })
            .await
            .map_err(|e| format!("Prune failed: {}", e))?;
    }

    // 3. Consistency.
    let lance_rows = {
        let db = LanceStorage::new(stage.join("corpus.lance")).connect().await?;
        let table = db.open_table(TABLE_NAME).execute().await.map_err(|e| e.to_string())?;
        table.count_rows(None).await.map_err(|e| e.to_string())? as u64
    };
    let tantivy_docs = TantivySearcher::open_or_create(stage.join("tantivy_index"))?.num_docs();
    if lance_rows != manifest.chunk_count || tantivy_docs != manifest.chunk_count {
        return Err(format!(
            "Passage counts disagree: lance {}, tantivy {}, manifest {}",
            lance_rows, tantivy_docs, manifest.chunk_count
        ));
    }
    println!("  {} passages in LanceDB, Tantivy and the manifest", lance_rows);

    // 4a. Per-article attribution.
    let file = std::fs::File::open(&args.raw).map_err(|e| format!("Opening {:?}: {}", args.raw, e))?;
    let mut tsv = String::from("article_id\ttitle\trevision_id\ttopic\tlevel\tsource_url\thistory_url\n");
    let mut articles = BTreeSet::new();
    let mut topics = BTreeSet::new();
    for line in BufReader::new(file).lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let a: RawArticle = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        let t = wiki_encode(&a.article_title);
        tsv.push_str(&format!(
            "{}\t{}\t{}\t{}\t{}\thttps://en.wikipedia.org/w/index.php?title={}&oldid={}\thttps://en.wikipedia.org/w/index.php?title={}&action=history\n",
            a.article_id,
            tsv_field(&a.article_title),
            a.revision_id,
            tsv_field(a.topic.as_deref().unwrap_or("")),
            a.level.map(|l| l.to_string()).unwrap_or_default(),
            t,
            a.revision_id,
            t
        ));
        articles.insert(a.article_id);
        if let Some(topic) = a.topic {
            topics.insert(topic);
        }
    }
    std::fs::write(stage.join("attribution.tsv"), &tsv).map_err(|e| e.to_string())?;
    let fetched = std::fs::metadata(&args.raw)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let fetched_date = unix_to_date(fetched);

    // 4b. Licence and dataset card.
    std::fs::write(stage.join("LICENSE"), license_text(&fetched_date)).map_err(|e| e.to_string())?;
    let info = LibraryInfo {
        format: LIBRARY_FORMAT,
        id: args.id.clone(),
        title: "Wikipedia Vital Articles (English)".into(),
        description: format!(
            "The {} articles Wikipedia editors rank as most essential (Vital Articles levels 1–4), indexed in full.",
            fmt_thousands(articles.len() as u64)
        ),
        article_count: articles.len() as u64,
        passage_count: manifest.chunk_count,
        embedding_model: manifest.embedding_model.clone(),
        source: "English Wikipedia".into(),
        source_retrieved: fetched_date.clone(),
        license: "CC-BY-SA-4.0".into(),
    };
    std::fs::write(stage.join("README.md"), dataset_card(&info, &topics)).map_err(|e| e.to_string())?;
    std::fs::write(stage.join("library.json"), serde_json::to_vec_pretty(&info).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;

    // 5. Tar + checksum.
    let tar_path = args.out.join(format!("{}.tar", args.id));
    println!("Writing {:?}...", tar_path);
    {
        let f = std::fs::File::create(&tar_path).map_err(|e| e.to_string())?;
        let mut builder = tar::Builder::new(std::io::BufWriter::new(f));
        builder.follow_symlinks(false);
        builder.append_dir_all(&args.id, &stage).map_err(|e| e.to_string())?;
        builder.into_inner().map_err(|e| e.to_string())?.flush().map_err(|e| e.to_string())?;
    }
    let (size, sha) = sha256_file(&tar_path)?;
    std::fs::write(args.out.join(format!("{}.tar.sha256", args.id)), format!("{}  {}.tar\n", sha, args.id))
        .map_err(|e| e.to_string())?;

    println!("\nLibrary:  {} ({} articles, {} passages)", info.id, info.article_count, info.passage_count);
    println!("Archive:  {:?}", tar_path);
    println!("Size:     {} bytes ({:.2} GB)", size, size as f64 / 1e9);
    println!("SHA-256:  {}", sha);
    Ok(())
}

fn sha256_file(path: &Path) -> Result<(u64, String), String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut size = 0u64;
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        size += n as u64;
    }
    Ok((size, format!("{:x}", hasher.finalize())))
}

fn fmt_thousands(n: u64) -> String {
    let s = n.to_string();
    let mut out = String::new();
    for (i, c) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

/// YYYY-MM-DD (UTC) from Unix seconds.
fn unix_to_date(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    // Civil-from-days (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{:04}-{:02}-{:02}", y, m, d)
}

fn license_text(retrieved: &str) -> String {
    format!(
        "This dataset is an adaptation of text from the English Wikipedia (https://en.wikipedia.org),\n\
retrieved {retrieved}, and is licensed under the Creative Commons Attribution-ShareAlike 4.0\n\
International License (CC BY-SA 4.0): https://creativecommons.org/licenses/by-sa/4.0/\n\
\n\
The licence applies to the whole dataset: the passage text, the vectors computed from it, and the\n\
search index built over it.\n\
\n\
Attribution: each article's title, the exact revision used, a link to that revision, and a link to\n\
its history page (which lists every contributor) are given in attribution.tsv.\n\
\n\
Changes: the article wikitext was converted to plain text (markup, templates, tables, images,\n\
references and reference sections removed; <math> kept as LaTeX), split into overlapping passages,\n\
and embedded with nomic-embed-text-v1.5. See README.md.\n\
\n\
This dataset is not produced, endorsed or affiliated with the Wikimedia Foundation. Wikipedia is a\n\
registered trademark of the Wikimedia Foundation, Inc.\n"
    )
}

fn dataset_card(info: &LibraryInfo, topics: &BTreeSet<String>) -> String {
    let topic_list = topics.iter().map(|t| format!("- {}", t)).collect::<Vec<_>>().join("\n");
    format!(
        r#"---
license: cc-by-sa-4.0
language:
- en
pretty_name: {title}
size_categories:
- 100K<n<1M
task_categories:
- text-retrieval
- question-answering
tags:
- wikipedia
- embeddings
- retrieval
source_datasets:
- original
---

# {title}

A ready-to-search library for [Alexandria](https://github.com/Aanuszkiewicz/Alexandria), an offline
research app. It is derived from the **English Wikipedia**. It is **not** produced, endorsed or
affiliated with the Wikimedia Foundation.

{description}

| | |
| :--- | :--- |
| Articles | {articles} |
| Passages | {passages} |
| Source | English Wikipedia, current revisions retrieved {retrieved} |
| Selection | [Vital Articles](https://en.wikipedia.org/wiki/Wikipedia:Vital_articles) levels 1–4, from the per-topic tracking categories |
| Embeddings | `nomic-ai/nomic-embed-text-v1.5`, 256 dims (Matryoshka), `search_document:` prefix |
| Licence | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |

## Contents

`{id}.tar` unpacks to `{id}/`:

- `corpus.lance/`: LanceDB table `chunks` (passage text, article and section, 256-dim vector) with an IVF-SQ index
- `tantivy_index/`: BM25 full-text index over the same passages
- `corpus_manifest.json`, `library.json`: what built the library
- `attribution.tsv`: one row per article, with title, revision id, link to that revision, and link to its history (authors)
- `LICENSE`, `README.md`

`attribution.tsv` is also published on its own, next to the archive.

## Changes from the original articles

Each article's wikitext was converted to plain text:
- removed: markup, templates (infoboxes, navboxes), tables, images and captions, references, and the References / See also / External links / Further reading sections;
- kept: math, as LaTeX (`$…$`), and a few inline templates, as their text (e.g. unit conversions).

The text was then split into passages per section, about 350 words each with 50-word overlap.
Each passage was embedded as `"<title> > <section>\n<text>"`, truncated to 512 tokens.

## Attribution and licence

The text is © Wikipedia contributors and was adapted under CC BY-SA 4.0. This dataset, including
the vectors and index derived from that text, is released under the same licence. To reuse it,
attribute each article you use. The links are in `attribution.tsv`: the revision link credits the
exact text, and the history link lists its authors.

## Topics

{topic_list}
"#,
        title = info.title,
        description = info.description,
        id = info.id,
        articles = fmt_thousands(info.article_count),
        passages = fmt_thousands(info.passage_count),
        retrieved = info.source_retrieved,
        topic_list = topic_list,
    )
}
