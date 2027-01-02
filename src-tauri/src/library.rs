//! Libraries: the searchable Wikipedia corpora, of which one is in use at a time.
//!
//! Each lives in its own folder, `<data dir>/libraries/<id>/`. A library sitting directly in the
//! data dir (where earlier versions installed it, and where `ingest_corpus` writes by default) is
//! recognised too. [`active`] is the one searches use, opened once and shared; [`select`] swaps it
//! without a restart. A library built locally (`ingest_corpus --data-dir <data dir>/libraries/<id>`)
//! appears in the list like a downloaded one.
//!
//! A library is one `.tar` (built by `examples/package_library.rs`) that unpacks to
//! `corpus.lance/`, `titles.sqlite`, `corpus_manifest.json`, `library.json`, `attribution.tsv`,
//! `LICENSE` and `README.md`. [`install`] takes it from inside the app (alpha builds bundle it) or
//! downloads it (resumable), checks its size and SHA-256, unpacks it, validates it, then moves it
//! into place.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::retrieval::encoders;
use crate::storage::lance::Prepared;

/// Bumped when the archive layout changes in a way older apps can't read.
/// 2: keyword search in `corpus.lance`, no `tantivy_index/`. Format 1 is upgraded when opened.
pub const LIBRARY_FORMAT: u32 = 2;
/// Format 1's keyword index, unused since format 2.
const OLD_INDEX: &str = "tantivy_index";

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
    pub description: &'static str,
    /// Empty until the library is hosted; it's then listed as not available yet.
    pub url: &'static str,
    /// Being worked on: listed as coming soon until it's hosted.
    pub coming_soon: bool,
    pub size: u64,
    pub sha256: &'static str,
}

/// The small library, offered on first run. The checksum fixes the exact bytes;
/// a new library is a new entry.
/// For testing against another server, set `ALEXANDRIA_LIBRARY_URL` (same archive bytes).
pub const DEFAULT_LIBRARY: RemoteLibrary = RemoteLibrary {
    id: "vital-en-v1",
    title: "Wikipedia Small",
    description: "The 10,000 most essential English articles, in full",
    url: "https://github.com/Aanuszkiewicz/Alexandria/releases/download/library-vital-en-v1-r2/vital-en-v1.tar",
    coming_soon: false,
    size: 705_387_008,
    sha256: "202fa53b0a6e2195bece1177e7fc1a109950c330ea5c18c4ba29c073b3edb589",
};

/// Every article's introduction, plus the small library's articles in full. Not built yet: once the
/// archive is on Hugging Face, fill in `url` (pinned to a revision), `size` and `sha256` from
/// `package_library`'s output.
pub const MEDIUM_LIBRARY: RemoteLibrary = RemoteLibrary {
    id: "medium-en-v1",
    title: "Wikipedia Medium",
    description: "The introduction to every English article, plus the 10,000 most essential in full",
    url: "",
    coming_soon: true,
    size: 0,
    sha256: "",
};

/// All of English Wikipedia, in full. Not built yet.
pub const FULL_LIBRARY: RemoteLibrary = RemoteLibrary {
    id: "full-en-v1",
    title: "Wikipedia Large",
    description: "Every English article, in full",
    url: "",
    coming_soon: false,
    size: 0,
    sha256: "",
};

/// Libraries the app offers, smallest first.
pub const CATALOG: [&RemoteLibrary; 3] = [&DEFAULT_LIBRARY, &MEDIUM_LIBRARY, &FULL_LIBRARY];

pub fn find(id: &str) -> Option<&'static RemoteLibrary> {
    CATALOG.into_iter().find(|l| l.id == id)
}

/// Files a library consists of.
const LIBRARY_ENTRIES: [&str; 8] = [
    "corpus.lance",
    OLD_INDEX,
    crate::storage::titles::TITLES_FILE,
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
        .filter(|_| lib.id == DEFAULT_LIBRARY.id)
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
        .filter(|u| !u.is_empty() && lib.id == DEFAULT_LIBRARY.id)
        .or_else(|| (!lib.url.is_empty()).then(|| lib.url.to_string()))
}

// ---------------------------------------------------------------------------------------------
// Installed libraries and the active one
// ---------------------------------------------------------------------------------------------

const ACTIVE_LIBRARY_KEY: &str = "active_library_id";

pub fn libraries_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("libraries")
}

#[derive(Debug, Clone)]
pub struct InstalledLibrary {
    pub id: String,
    pub dir: PathBuf,
    pub info: Option<LibraryInfo>,
}

/// Every finished library on disk: the manifest is written last, so a build still running or cut
/// short has none. Reads only small metadata files.
pub fn installed(data_dir: &Path) -> Vec<InstalledLibrary> {
    let present = |d: &Path| d.join("corpus.lance").join("chunks.lance").is_dir() && encoders::manifest_path(d).exists();
    let mut out: Vec<InstalledLibrary> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(libraries_dir(data_dir)) {
        for dir in entries.flatten().map(|e| e.path()).filter(|d| present(d)) {
            if let Some(id) = dir.file_name().and_then(|n| n.to_str()).map(String::from) {
                out.push(InstalledLibrary { id, info: installed_info(&dir), dir });
            }
        }
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    if present(data_dir) {
        let info = installed_info(data_dir);
        let id = info.as_ref().map(|i| i.id.clone()).unwrap_or_else(|| "local".into());
        if !out.iter().any(|l| l.id == id) {
            out.insert(0, InstalledLibrary { id, dir: data_dir.to_path_buf(), info });
        }
    }
    out
}

/// An open library: passages, titles and credits, ready to search.
pub struct Library {
    pub id: String,
    pub dir: PathBuf,
    pub info: Option<LibraryInfo>,
    pub passages: crate::storage::lance::LanceStorage,
    pub titles: crate::storage::titles::Titles,
    pub passage_count: u64,
    /// The vectors came from the embedder this app uses, so search by meaning works.
    pub vectors_match: bool,
    attribution: OnceLock<HashMap<String, ArticleAttribution>>,
}

impl Library {
    fn open(lib: &InstalledLibrary) -> Result<Self, String> {
        // One at a time: opening may build indexes, and two builds of one library would collide.
        static OPENING: Mutex<()> = Mutex::new(());
        let _turn = OPENING.lock().unwrap_or_else(|p| p.into_inner());
        let passages = crate::storage::lance::LanceStorage::new(lib.dir.join("corpus.lance"));
        let Prepared { titles, passages: passage_count, complete } =
            wait_for(passages.prepare(&lib.dir)).map_err(|e| format!("The library can't be opened. {}", e))?;
        // Only now that the library works without it.
        let old = lib.dir.join(OLD_INDEX);
        if complete && old.exists() {
            match std::fs::remove_dir_all(&old) {
                Ok(()) => log::info!("[Library] {}: removed the old keyword index", lib.id),
                Err(e) => log::warn!("[Library] {}: couldn't remove the old keyword index: {}", lib.id, e),
            }
        }
        Ok(Self {
            id: lib.id.clone(),
            info: lib.info.clone(),
            passages,
            titles,
            passage_count,
            vectors_match: encoders::corpus_vectors_match(&lib.dir),
            dir: lib.dir.clone(),
            attribution: OnceLock::new(),
        })
    }

    /// Every passage of the article with this title, in reading order; none if there isn't one.
    pub async fn article(&self, title: &str) -> Result<Vec<crate::storage::lance::Passage>, String> {
        match self.titles.article_id(title)? {
            Some(id) => self.passages.article(id).await,
            None => Ok(Vec::new()),
        }
    }

    pub fn title(&self) -> String {
        display_title(&self.id, self.info.as_ref())
    }
}

/// Run `work` to the end from ordinary code, wherever it's called.
fn wait_for<T: Send>(work: impl std::future::Future<Output = T> + Send) -> T {
    let runtime = crate::storage::lance::runtime();
    // On a thread of its own: the caller may be running on a runtime, where blocking panics.
    std::thread::scope(|s| s.spawn(|| runtime.block_on(work)).join()).unwrap_or_else(|p| std::panic::resume_unwind(p))
}

/// The catalog's title, so a downloaded library is named as the app names it now, else the
/// library's own, else a plain description of a local build.
pub fn display_title(id: &str, info: Option<&LibraryInfo>) -> String {
    match (find(id), info) {
        (Some(l), _) => l.title.into(),
        (None, Some(i)) => i.title.clone(),
        (None, None) if id == "local" => "Locally built library".into(),
        (None, None) => id.into(),
    }
}

static ACTIVE: RwLock<Option<Arc<Library>>> = RwLock::new(None);

/// The library searches use: the user's choice, or the first one that opens. Opened once, then
/// shared; a search already running keeps the library it started with. Blocking on first use.
pub fn active() -> Option<Arc<Library>> {
    if let Some(lib) = ACTIVE.read().unwrap_or_else(|p| p.into_inner()).as_ref() {
        return Some(lib.clone());
    }
    let mut slot = ACTIVE.write().unwrap_or_else(|p| p.into_inner());
    if slot.is_none() {
        let mut libs = installed(&crate::storage::resolve_data_dir());
        if libs.is_empty() {
            return None;
        }
        let chosen = crate::get_state_store().get_setting(ACTIVE_LIBRARY_KEY).ok().flatten();
        libs.sort_by_key(|l| Some(&l.id) != chosen.as_ref()); // stable: the choice first
        *slot = libs.iter().find_map(|l| match Library::open(l) {
            Ok(lib) => Some(Arc::new(lib)),
            Err(e) => {
                log::warn!("[Library] {}: {}", l.id, e);
                None
            }
        });
    }
    slot.clone()
}

/// Make `id` the library every search uses from now on, and remember it.
pub fn select(id: &str) -> Result<Arc<Library>, String> {
    let lib = installed(&crate::storage::resolve_data_dir())
        .into_iter()
        .find(|l| l.id == id)
        .ok_or("That library isn't installed.")?;
    let opened = Arc::new(Library::open(&lib)?); // open first: a failure leaves the current one in use
    crate::get_state_store().set_setting(ACTIVE_LIBRARY_KEY, id)?;
    *ACTIVE.write().unwrap_or_else(|p| p.into_inner()) = Some(opened.clone());
    Ok(opened)
}

/// Reopen from disk on next use.
fn reload() {
    *ACTIVE.write().unwrap_or_else(|p| p.into_inner()) = None;
}

/// Delete an installed library that isn't in use. Only ever touches `libraries/<id>/`.
pub fn remove(id: &str) -> Result<(), String> {
    if active().map(|l| l.id == id).unwrap_or(false) {
        return Err("This library is in use. Switch to another one first.".into());
    }
    let data_dir = crate::storage::resolve_data_dir();
    let lib = installed(&data_dir).into_iter().find(|l| l.id == id).ok_or("That library isn't installed.")?;
    if lib.dir.parent() != Some(libraries_dir(&data_dir).as_path()) {
        return Err("This library was built outside the app, so Alexandria won't delete it.".into());
    }
    std::fs::remove_dir_all(&lib.dir).map_err(|e| format!("Couldn't delete the library: {}", e))
}

/// Why the library in `data_dir` can't be used, if it can't. `None` when it's fine or absent.
pub fn damage(data_dir: &Path) -> Option<String> {
    let dir = data_dir.join("corpus.lance");
    if !dir.is_dir() {
        return None;
    }
    let passages = crate::storage::lance::LanceStorage::new(dir);
    wait_for(passages.passage_count()).err().map(|e| format!("The library is damaged ({}).", e))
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

/// Revision and links for an article, from the library's `attribution.tsv` (keyed by title,
/// case-insensitive). `None` for libraries without one.
pub fn attribution_for(title: &str) -> Option<ArticleAttribution> {
    let lib = active()?;
    lib.attribution.get_or_init(|| load_attribution(&lib.dir)).get(&title.to_lowercase()).cloned()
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
    /// Which library this is about.
    pub id: String,
    /// "idle" | "downloading" | "verifying" | "unpacking" | "done" | "error"
    pub stage: String,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub error: Option<String>,
}

static PROGRESS: Mutex<Option<InstallProgress>> = Mutex::new(None);
static CANCEL: OnceLock<std::sync::atomic::AtomicBool> = OnceLock::new();

/// Id of the library being installed (or last installed).
static INSTALLING: Mutex<String> = Mutex::new(String::new());

fn lock_installing() -> std::sync::MutexGuard<'static, String> {
    INSTALLING.lock().unwrap_or_else(|p| p.into_inner())
}

fn cancel_flag() -> &'static std::sync::atomic::AtomicBool {
    CANCEL.get_or_init(|| std::sync::atomic::AtomicBool::new(false))
}

fn set_progress(mut p: InstallProgress) {
    p.id = lock_installing().clone();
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

/// Download, verify, unpack and install `lib`. Reports through [`progress`].
pub async fn install(lib: &RemoteLibrary) -> Result<(), String> {
    cancel_flag().store(false, std::sync::atomic::Ordering::SeqCst);
    *lock_installing() = lib.id.into();
    set_progress(InstallProgress { stage: "downloading".into(), bytes_total: lib.size, ..Default::default() });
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
    // Fresh from a format 1 archive, and nothing reads it.
    let _ = std::fs::remove_dir_all(staged.join(OLD_INDEX));
    swap_into_place(&staged, &libraries_dir(&data_dir).join(lib.id), &work)?;
    // An earlier version of the app kept this library directly in the data dir: that copy is
    // now replaced.
    if installed_info(&data_dir).map(|i| i.id == lib.id).unwrap_or(false) {
        for name in LIBRARY_ENTRIES {
            let old = data_dir.join(name);
            let _ = if old.is_dir() { std::fs::remove_dir_all(&old) } else { std::fs::remove_file(&old) };
        }
    }

    let _ = tokio::fs::remove_dir_all(&work).await;
    reload();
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
            set_progress(InstallProgress { stage: "downloading".into(), bytes_done: have, bytes_total: total, ..Default::default() });
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    set_progress(InstallProgress { stage: "downloading".into(), bytes_done: have, bytes_total: total, ..Default::default() });
    Ok(())
}

pub(crate) fn sha256_file(path: &Path) -> Result<(u64, String), String> {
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
    if !staged.join("corpus.lance").join("chunks.lance").is_dir() {
        return Err("The library is incomplete.".into());
    }
    Ok(())
}

/// Move `staged` to `target`. A copy already there is put back if that fails.
fn swap_into_place(staged: &Path, target: &Path, work: &Path) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Installing the library failed: {}", e);
    let old = work.join("previous");
    let _ = std::fs::remove_dir_all(&old);
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(failed)?;
    }
    let had_old = target.exists();
    if had_old {
        std::fs::rename(target, &old).map_err(failed)?;
    }
    if let Err(e) = std::fs::rename(staged, target) {
        if had_old {
            let _ = std::fs::rename(&old, target);
        }
        return Err(failed(e));
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn manifest(dir: &Path) {
        let m = encoders::CorpusManifest { embedding_model: encoders::EMBEDDER.id.into(), embedding_dim: 256, chunk_count: 1, built_at: "0".into() };
        encoders::write_manifest(dir, &m).unwrap();
    }

    /// A library of one-passage articles, as an earlier version left it: no indexes, and the old one.
    fn old_library(d: &Path, titles: &[&str]) {
        manifest(d);
        std::fs::create_dir_all(d.join(OLD_INDEX)).unwrap();
        std::fs::write(d.join(OLD_INDEX).join("meta.json"), "{}").unwrap();
        let passages: Vec<_> = titles
            .iter()
            .enumerate()
            .map(|(i, t)| crate::storage::WikiChunkRecord {
                chunk_id: i as u64 * 10_000, article_id: i as u32, article_title: t.to_string(), section_path: String::new(), stratum: 0,
                text: format!("An article on subject {}.", i), vector: vec![0.1; 256],
            })
            .collect();
        wait_for(crate::storage::lance::LanceStorage::new(d.join("corpus.lance")).insert_chunks(&passages)).unwrap();
    }

    pub(crate) fn open_library(titles: &[&str]) -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        old_library(dir.path(), titles);
        let lib = Library::open(&installed(dir.path())[0]).unwrap();
        (dir, lib)
    }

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
        std::fs::create_dir_all(d.join("corpus.lance/chunks.lance/_versions")).unwrap();
        std::fs::write(d.join("corpus.lance/chunks.lance/_versions/1.manifest"), "not a manifest").unwrap();
        manifest(d);
        assert!(damage(d).is_some());
        let lib = &installed(d)[0];
        assert!(Library::open(lib).is_err());
    }

    #[test]
    fn upgrading_removes_the_old_index_only_once_the_library_opens() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let old = d.join(OLD_INDEX);
        old_library(d, &["Ice"]);
        // Out of the way, as if damaged.
        std::fs::rename(d.join("corpus.lance/chunks.lance/_versions"), d.join("aside")).unwrap();
        assert!(Library::open(&installed(d)[0]).is_err() && damage(d).is_some());
        assert!(old.join("meta.json").exists());

        std::fs::rename(d.join("aside"), d.join("corpus.lance/chunks.lance/_versions")).unwrap();
        let lib = Library::open(&installed(d)[0]).unwrap();
        assert!(lib.passage_count == 1 && damage(d).is_none());
        assert!(!old.exists());
    }

    /// A full disk or a read-only folder mustn't take a working library away.
    #[cfg(unix)]
    #[test]
    fn a_library_that_cannot_be_upgraded_still_opens() {
        use std::os::unix::fs::PermissionsExt;
        fn set(path: &Path, mode: u32) {
            if path.is_dir() {
                let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
                for e in std::fs::read_dir(path).unwrap().flatten() {
                    set(&e.path(), mode);
                }
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        old_library(d, &["Ice", "Rome"]);
        set(d, 0o555);
        let opened = Library::open(&installed(d)[0]);
        set(d, 0o755);
        let lib = opened.unwrap();
        assert_eq!(lib.titles.article_id("rome").unwrap(), Some(1));
        assert_eq!(wait_for(lib.article("Rome")).unwrap().len(), 1);
        assert_eq!(wait_for(lib.passages.search_knn(&[0.1; 256], 5)).unwrap().len(), 2);
        assert!(d.join(OLD_INDEX).exists());
        // Next time, with room to write, the upgrade completes.
        assert!(Library::open(&installed(d)[0]).is_ok() && !d.join(OLD_INDEX).exists());
    }

    #[test]
    fn opening_a_library_twice_at_once_works() {
        let dir = tempfile::tempdir().unwrap();
        old_library(dir.path(), &["Ice"]);
        let lib = &installed(dir.path())[0];
        std::thread::scope(|s| {
            let opening: Vec<_> = (0..4).map(|_| s.spawn(|| Library::open(lib).map(|l| l.passage_count))).collect();
            for o in opening {
                assert_eq!(o.join().unwrap(), Ok(1));
            }
        });
    }

    #[test]
    fn swap_replaces_the_library() {
        let dir = tempfile::tempdir().unwrap();
        let (target, staged, work) = (dir.path().join("libraries/x"), dir.path().join("staged"), dir.path().join("work"));
        std::fs::create_dir_all(&target).unwrap();
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::create_dir_all(&work).unwrap();
        std::fs::write(target.join("old"), "old").unwrap();
        std::fs::write(staged.join("new"), "new").unwrap();
        swap_into_place(&staged, &target, &work).unwrap();
        assert!(target.join("new").exists() && !target.join("old").exists());
        // Nothing staged: the library in place survives.
        assert!(swap_into_place(&staged, &target, &work).is_err());
        assert!(target.join("new").exists());
    }

    #[test]
    fn finds_libraries_in_the_data_dir_and_in_their_own_folders() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        for sub in ["corpus.lance/chunks.lance", "libraries/full-en-v1/corpus.lance/chunks.lance", "libraries/half-copied/corpus.lance"] {
            std::fs::create_dir_all(d.join(sub)).unwrap();
        }
        std::fs::create_dir_all(d.join("libraries/still-building/corpus.lance/chunks.lance")).unwrap();
        for finished in ["", "libraries/full-en-v1", "libraries/half-copied"] {
            manifest(&d.join(finished));
        }
        let ids: Vec<String> = installed(d).into_iter().map(|l| l.id).collect();
        assert_eq!(ids, ["local", "full-en-v1"]);
    }

    #[test]
    fn known_libraries_use_the_apps_name() {
        let info = |id: &str| LibraryInfo {
            format: LIBRARY_FORMAT, id: id.into(), title: "Its own title".into(), description: String::new(), article_count: 0,
            passage_count: 0, embedding_model: String::new(), source: String::new(), source_retrieved: String::new(), license: String::new(),
        };
        assert_eq!(display_title("vital-en-v1", Some(&info("vital-en-v1"))), "Wikipedia Small");
        assert_eq!(display_title("full-en-v1", None), "Wikipedia Large");
        assert_eq!(display_title("my-own", Some(&info("my-own"))), "Its own title");
        assert_eq!(display_title("local", None), "Locally built library");
    }

    #[test]
    fn hosted_libraries_can_be_verified() {
        for lib in CATALOG.iter().filter(|l| !l.url.is_empty()) {
            assert!(lib.size > 0 && lib.sha256.len() == 64, "{} needs a size and checksum", lib.id);
        }
    }
}
