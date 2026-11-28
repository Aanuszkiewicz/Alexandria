//! Installable libraries: the searchable corpus a user downloads on first run.
//!
//! A library is one `.tar` (built by `examples/package_library.rs`) that unpacks to
//! `corpus.lance/`, `tantivy_index/`, `corpus_manifest.json`, `library.json`, `attribution.tsv`,
//! `LICENSE` and `README.md`. [`install`] takes it from inside the app (alpha builds bundle it) or
//! downloads it (resumable), checks its size and SHA-256, unpacks it beside the data dir,
//! validates it, then swaps it into place.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::retrieval::encoders;

/// Bumped when the archive layout changes in a way older apps can't read.
pub const LIBRARY_FORMAT: u32 = 1;

/// `library.json`: what a library is. Written by the packager, shown in the app.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryInfo {
    pub format: u32,
    pub id: String,
    pub title: String,
    pub description: String,
    pub article_count: u64,
    pub passage_count: u64,
    pub embedding_model: String,
    pub source: String,
    /// YYYY-MM-DD the source text was retrieved.
    pub source_retrieved: String,
    pub license: String,
}

/// A library the app can download.
pub struct RemoteLibrary {
    pub id: &'static str,
    pub title: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

/// The library offered on first run. `url` is pinned to an exact dataset revision, so the bytes
/// behind it never change; a new library is a new entry.
/// For testing against another server, set `ALEXANDRIA_LIBRARY_URL` (same archive bytes).
pub const DEFAULT_LIBRARY: RemoteLibrary = RemoteLibrary {
    id: "vital-en-v1",
    title: "Wikipedia Vital Articles (English)",
    url: "",
    size: 1_023_547_904,
    sha256: "9b95eb9a3e9fc27b8fa7dd4b527a509aca359394159571792d19b6a84d32b862",
};

/// Files a library consists of, as they sit in the data dir.
const LIBRARY_ENTRIES: [&str; 7] = [
    "corpus.lance",
    "tantivy_index",
    "corpus_manifest.json",
    "library.json",
    "attribution.tsv",
    "LICENSE",
    "README.md",
];

/// The app's resource directory (`Alexandria.app/Contents/Resources`), set at startup.
static RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn set_resource_dir(dir: PathBuf) {
    let _ = RESOURCE_DIR.set(dir);
}

/// The library archive shipped inside the app, if this build includes one (alpha builds made
/// with `tauri.bundle-library.conf.json`). `ALEXANDRIA_LIBRARY_ARCHIVE` points at one for tests.
pub fn bundled_archive(lib: &RemoteLibrary) -> Option<PathBuf> {
    std::env::var_os("ALEXANDRIA_LIBRARY_ARCHIVE")
        .map(PathBuf::from)
        .or_else(|| RESOURCE_DIR.get().map(|d| d.join("library").join(format!("{}.tar", lib.id))))
        .filter(|p| p.is_file())
}

/// True when the library can be installed: shipped with the app or downloadable.
pub fn is_available(lib: &RemoteLibrary) -> bool {
    bundled_archive(lib).is_some() || download_url(lib).is_some()
}

fn download_url(lib: &RemoteLibrary) -> Option<String> {
    std::env::var("ALEXANDRIA_LIBRARY_URL")
        .ok()
        .filter(|u| !u.is_empty())
        .or_else(|| (!lib.url.is_empty()).then(|| lib.url.to_string()))
}

/// True when the data dir holds a searchable library (installed, or built locally with
/// `ingest_corpus`). A library whose index won't open counts as missing, so setup offers to
/// reinstall it instead of search silently returning nothing.
pub fn is_installed(data_dir: &Path) -> bool {
    damage(data_dir).is_none() && encoders::read_manifest(data_dir).is_some()
}

/// Why the library in `data_dir` can't be used, if it can't. `None` when it's fine or absent.
pub fn damage(data_dir: &Path) -> Option<String> {
    let index = data_dir.join("tantivy_index");
    if !index.join("meta.json").exists() {
        return None;
    }
    if !data_dir.join("corpus.lance").is_dir() {
        return Some("The library's passage store is missing.".into());
    }
    crate::storage::tantivy::TantivySearcher::open_or_create(&index)
        .err()
        .map(|e| format!("The library's search index is damaged ({}).", e))
}

/// `library.json` of the installed library. `None` for a locally built development library.
pub fn installed_info(data_dir: &Path) -> Option<LibraryInfo> {
    let bytes = std::fs::read(data_dir.join("library.json")).ok()?;
    serde_json::from_slice(&bytes).ok()
}

// ---------------------------------------------------------------------------------------------
// Attribution
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArticleAttribution {
    pub revision_id: u64,
    pub source_url: String,
    pub history_url: String,
}

static ATTRIBUTION: Mutex<Option<HashMap<String, ArticleAttribution>>> = Mutex::new(None);

/// Revision and links for an article, from the library's `attribution.tsv` (keyed by title,
/// case-insensitive). `None` for libraries without one.
pub fn attribution_for(title: &str) -> Option<ArticleAttribution> {
    let mut guard = ATTRIBUTION.lock().unwrap_or_else(|p| p.into_inner());
    if guard.is_none() {
        *guard = Some(load_attribution(&crate::storage::resolve_data_dir()));
    }
    guard.as_ref().and_then(|m| m.get(&title.to_lowercase()).cloned())
}

fn load_attribution(data_dir: &Path) -> HashMap<String, ArticleAttribution> {
    let Ok(text) = std::fs::read_to_string(data_dir.join("attribution.tsv")) else {
        return HashMap::new();
    };
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split('\t').collect();
            if f.len() < 7 {
                return None;
            }
            Some((
                f[1].to_lowercase(),
                ArticleAttribution {
                    revision_id: f[2].parse().ok()?,
                    source_url: f[5].to_string(),
                    history_url: f[6].to_string(),
                },
            ))
        })
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Install
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Default, Serialize)]
pub struct InstallProgress {
    /// "idle" | "downloading" | "verifying" | "unpacking" | "done" | "error"
    pub stage: String,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub error: Option<String>,
}

static PROGRESS: Mutex<Option<InstallProgress>> = Mutex::new(None);
static CANCEL: OnceLock<std::sync::atomic::AtomicBool> = OnceLock::new();

fn cancel_flag() -> &'static std::sync::atomic::AtomicBool {
    CANCEL.get_or_init(|| std::sync::atomic::AtomicBool::new(false))
}

fn set_progress(p: InstallProgress) {
    if let Ok(mut g) = PROGRESS.lock() {
        *g = Some(p);
    }
}

pub fn progress() -> InstallProgress {
    PROGRESS
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or_else(|| InstallProgress { stage: "idle".into(), ..Default::default() })
}

pub fn is_busy() -> bool {
    matches!(progress().stage.as_str(), "downloading" | "verifying" | "unpacking")
}

pub fn cancel() {
    cancel_flag().store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Bytes free on the volume holding `path` (macOS only for now), if known.
pub fn free_disk_bytes(path: &Path) -> Option<u64> {
    #[cfg(target_os = "macos")]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let c = CString::new(path.as_os_str().as_bytes()).ok()?;
        let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: `c` is a valid NUL-terminated path and `st` is a properly sized out-parameter.
        if unsafe { libc::statvfs(c.as_ptr(), &mut st) } == 0 {
            return Some(st.f_bavail as u64 * st.f_frsize as u64);
        }
        None
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        None
    }
}

/// Download, verify, unpack and install `lib` into the data dir. Reports through [`progress`].
pub async fn install(lib: &RemoteLibrary) -> Result<(), String> {
    cancel_flag().store(false, std::sync::atomic::Ordering::SeqCst);
    let res = install_inner(lib).await;
    match &res {
        Ok(()) => set_progress(InstallProgress { stage: "done".into(), ..Default::default() }),
        Err(e) => set_progress(InstallProgress { stage: "error".into(), error: Some(e.clone()), ..Default::default() }),
    }
    res
}

async fn install_inner(lib: &RemoteLibrary) -> Result<(), String> {
    let data_dir = crate::storage::resolve_data_dir();
    let work = data_dir.join("downloads");
    tokio::fs::create_dir_all(&work).await.map_err(|e| e.to_string())?;
    let part = work.join(format!("{}.tar.part", lib.id));

    // Use the copy shipped inside the app if there is one; otherwise download.
    let bundled = bundled_archive(lib);
    let url = if bundled.is_some() {
        None
    } else {
        Some(download_url(lib).ok_or("No download location is set for this library yet.")?)
    };
    let archive = bundled.clone().unwrap_or_else(|| part.clone());

    // Room for whatever is left to download plus the unpacked copy, with 1 GB to spare.
    if lib.size > 0 {
        let to_download = if bundled.is_some() {
            0
        } else {
            let have = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
            lib.size - have.min(lib.size)
        };
        let need = to_download + lib.size + 1_000_000_000;
        if let Some(free) = free_disk_bytes(&data_dir) {
            if free < need {
                return Err(format!(
                    "Not enough disk space: the library needs {:.1} GB free, and {:.1} GB is available.",
                    need as f64 / 1e9,
                    free as f64 / 1e9
                ));
            }
        }
    }

    if let Some(url) = &url {
        download_resumable(url, &part, lib.size).await?;
    }

    set_progress(InstallProgress { stage: "verifying".into(), bytes_total: lib.size, ..Default::default() });
    let for_hash = archive.clone();
    let (size, sha) = tokio::task::spawn_blocking(move || sha256_file(&for_hash))
        .await
        .map_err(|e| e.to_string())??;
    let intact = (lib.size == 0 || size == lib.size) && (lib.sha256.is_empty() || sha == lib.sha256);
    if !intact {
        if bundled.is_some() {
            return Err("The library included with the app is damaged. Please reinstall Alexandria.".into());
        }
        let _ = tokio::fs::remove_file(&part).await;
        return Err(if size != lib.size {
            format!("The download is incomplete ({} of {} bytes). Please try again.", size, lib.size)
        } else {
            "The download was corrupted (checksum mismatch). Please try again.".into()
        });
    }

    set_progress(InstallProgress { stage: "unpacking".into(), ..Default::default() });
    let id = lib.id.to_string();
    let work_for_unpack = work.clone();
    let staged = tokio::task::spawn_blocking(move || unpack(&archive, &work_for_unpack, &id))
        .await
        .map_err(|e| e.to_string())??;
    validate(&staged)?;
    swap_into_place(&staged, &data_dir)?;

    let _ = tokio::fs::remove_dir_all(&work).await;
    if let Ok(mut g) = ATTRIBUTION.lock() {
        *g = None;
    }
    Ok(())
}

async fn download_resumable(url: &str, part: &Path, expected: u64) -> Result<(), String> {
    use futures::StreamExt;

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let mut have = tokio::fs::metadata(part).await.map(|m| m.len()).unwrap_or(0);
    if expected > 0 && have == expected {
        return Ok(());
    }
    let mut req = client.get(url);
    if have > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={}-", have));
    }
    let res = req.send().await.map_err(|e| format!("Download failed: {}", e))?;
    let status = res.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        // Our partial file is bigger than the archive: start over.
        let _ = tokio::fs::remove_file(part).await;
        return Box::pin(download_resumable(url, part, expected)).await;
    }
    if !status.is_success() {
        return Err(format!("Download failed (HTTP {})", status));
    }
    let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT;
    if !resumed {
        have = 0; // The server ignored the range: start from the beginning.
    }
    let total = if expected > 0 { expected } else { have + res.content_length().unwrap_or(0) };

    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(resumed)
        .truncate(!resumed)
        .open(part)
        .map_err(|e| e.to_string())?;
    let mut stream = res.bytes_stream();
    let mut last = std::time::Instant::now();
    loop {
        if cancel_flag().load(std::sync::atomic::Ordering::SeqCst) {
            return Err("Download paused. It will resume where it left off.".into());
        }
        let next = tokio::time::timeout(std::time::Duration::from_secs(60), stream.next())
            .await
            .map_err(|_| "Download stalled (no data for 60 s). It will resume where it left off.".to_string())?;
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|e| format!("Download interrupted: {}. It will resume where it left off.", e))?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        have += chunk.len() as u64;
        if last.elapsed() >= std::time::Duration::from_millis(250) {
            last = std::time::Instant::now();
            set_progress(InstallProgress { stage: "downloading".into(), bytes_done: have, bytes_total: total, error: None });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    set_progress(InstallProgress { stage: "downloading".into(), bytes_done: have, bytes_total: total, error: None });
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

/// Unpack into `<work>/unpack/` and return the library's top-level directory.
fn unpack(archive: &Path, work: &Path, id: &str) -> Result<PathBuf, String> {
    let dest = work.join("unpack");
    if dest.exists() {
        std::fs::remove_dir_all(&dest).map_err(|e| e.to_string())?;
    }
    std::fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
    let f = std::fs::File::open(archive).map_err(|e| e.to_string())?;
    let mut ar = tar::Archive::new(std::io::BufReader::new(f));
    ar.set_preserve_permissions(false);
    // `unpack` refuses entries that would land outside `dest` (absolute paths, `..`).
    ar.unpack(&dest).map_err(|e| format!("Unpacking the library failed: {}", e))?;
    let root = dest.join(id);
    if !root.is_dir() {
        return Err(format!("The archive does not contain {}/", id));
    }
    Ok(root)
}

fn validate(staged: &Path) -> Result<(), String> {
    let info = installed_info(staged).ok_or("The library is missing library.json.")?;
    if info.format > LIBRARY_FORMAT {
        return Err("This library needs a newer version of Alexandria.".into());
    }
    let manifest = encoders::read_manifest(staged).ok_or("The library is missing corpus_manifest.json.")?;
    if manifest.embedding_model != encoders::EMBEDDER.id {
        return Err(format!("The library was built with {}, which this app can't search.", manifest.embedding_model));
    }
    if !staged.join("tantivy_index").join("meta.json").exists() || !staged.join("corpus.lance").is_dir() {
        return Err("The library is incomplete.".into());
    }
    Ok(())
}

/// Move the current library aside, move the new one in, then delete the old one. If a move
/// fails part-way, the old files are put back.
fn swap_into_place(staged: &Path, data_dir: &Path) -> Result<(), String> {
    let old = data_dir.join("downloads").join("previous");
    let _ = std::fs::remove_dir_all(&old);
    std::fs::create_dir_all(&old).map_err(|e| e.to_string())?;

    let mut moved_old: Vec<&str> = Vec::new();
    let restore = |moved: &[&str]| {
        for name in moved {
            let _ = std::fs::remove_dir_all(data_dir.join(name));
            let _ = std::fs::remove_file(data_dir.join(name));
            let _ = std::fs::rename(old.join(name), data_dir.join(name));
        }
    };
    for name in LIBRARY_ENTRIES {
        let cur = data_dir.join(name);
        if cur.exists() {
            if let Err(e) = std::fs::rename(&cur, old.join(name)) {
                restore(&moved_old);
                return Err(format!("Installing the library failed: {}", e));
            }
            moved_old.push(name);
        }
    }
    for name in LIBRARY_ENTRIES {
        let src = staged.join(name);
        if src.exists() {
            if let Err(e) = std::fs::rename(&src, data_dir.join(name)) {
                restore(&moved_old);
                return Err(format!("Installing the library failed: {}", e));
            }
        }
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attribution_parses_rows_and_skips_bad_ones() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("attribution.tsv"),
            "article_id\ttitle\trevision_id\ttopic\tlevel\tsource_url\thistory_url\n\
             1\tBlack hole\t42\tPhysical sciences\t3\thttps://s\thttps://h\n\
             2\tbroken row\n",
        )
        .unwrap();
        let map = load_attribution(dir.path());
        assert_eq!(map.len(), 1);
        assert_eq!(map["black hole"].revision_id, 42);
    }

    #[test]
    fn damaged_index_counts_as_not_installed() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        std::fs::create_dir_all(d.join("tantivy_index")).unwrap();
        std::fs::write(d.join("tantivy_index/meta.json"), "not json").unwrap();
        std::fs::create_dir_all(d.join("corpus.lance")).unwrap();
        encoders::write_manifest(d, &encoders::CorpusManifest {
            embedding_model: encoders::EMBEDDER.id.into(),
            embedding_dim: 256,
            chunk_count: 1,
            built_at: "0".into(),
        })
        .unwrap();
        assert!(damage(d).is_some());
        assert!(!is_installed(d));
    }

    #[test]
    fn swap_replaces_library_and_keeps_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("data");
        let staged = dir.path().join("staged");
        std::fs::create_dir_all(data.join("tantivy_index")).unwrap();
        std::fs::write(data.join("tantivy_index/old"), "old").unwrap();
        std::fs::write(data.join("app_state.sqlite"), "notes").unwrap();
        std::fs::create_dir_all(staged.join("tantivy_index")).unwrap();
        std::fs::write(staged.join("tantivy_index/new"), "new").unwrap();
        std::fs::write(staged.join("library.json"), "{}").unwrap();

        swap_into_place(&staged, &data).unwrap();
        assert!(data.join("tantivy_index/new").exists());
        assert!(!data.join("tantivy_index/old").exists());
        assert!(data.join("library.json").exists());
        assert_eq!(std::fs::read_to_string(data.join("app_state.sqlite")).unwrap(), "notes");
    }
}
