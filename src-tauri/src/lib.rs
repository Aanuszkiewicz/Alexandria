pub mod profiler;
pub mod storage;
pub mod retrieval;
pub mod sidecar;
pub mod generation;
pub mod models;
pub mod library;
pub mod logging;
pub mod sources;
pub mod updates;

use std::collections::HashMap;
use std::sync::OnceLock;
use serde::{Deserialize, Serialize};
use generation::{EventSink, StreamEvent};
use storage::state::{AppStateStore, NotebookRecord, PinnedSourceRecord, ProjectNoteRecord, ChatThreadRecord};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullArticleSection {
    pub section_path: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullArticleRecord {
    pub title: String,
    pub sections: Vec<FullArticleSection>,
    pub full_text: String,
    /// False when the title isn't in the local index.
    pub found: bool,
    /// Revision and links required to credit the source article (CC BY-SA).
    pub attribution: Option<library::ArticleAttribution>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct SearchRequest {
    pub query: String,
    pub top_k: usize,
    pub pinned_articles: Vec<String>,
    #[serde(default)]
    pub restrict_to_pinned: bool,
    /// Search this notebook's own sources too.
    #[serde(default)]
    pub notebook_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GroundedChunkResult {
    pub chunk_id: u64,
    pub article_id: u32,
    pub article_title: String,
    pub section_path: String,
    pub stratum: u8,
    pub text: String,
    pub rrf_score: f32,
    /// Set for passages from the user's own sources; `None` for the library.
    #[serde(default)]
    pub source_id: Option<String>,
}

/// Catalog entry plus live install/download state, as shown in the model picker.
#[derive(Debug, Clone, Serialize)]
pub struct ModelOption {
    #[serde(flatten)]
    pub def: models::ModelDefinition,
    pub is_downloaded: bool,
    pub is_active: bool,
    pub is_recommended: bool,
    pub is_downloading: bool,
    pub download_progress_pct: Option<f32>,
    pub download_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadStatus {
    pub model_id: String,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub progress_pct: f32,
    pub speed_mb_s: f32,
    pub is_downloading: bool,
    pub is_complete: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunnerInfo {
    pub name: String,
    pub port: u16,
    pub is_online: bool,
    pub latency_ms: Option<u64>,
    pub active_model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CorpusStats {
    pub passages: u64,
}

/// What a model download has been told to do.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Stop {
    No,
    /// Keep the partial file, so downloading again resumes.
    Pause,
    Cancel,
}

static ACTIVE_DOWNLOADS: OnceLock<std::sync::Arc<tokio::sync::RwLock<HashMap<String, DownloadStatus>>>> = OnceLock::new();
static CANCEL_CHANNELS: OnceLock<std::sync::Arc<tokio::sync::RwLock<HashMap<String, tokio::sync::watch::Sender<Stop>>>>> = OnceLock::new();

fn get_active_downloads() -> &'static std::sync::Arc<tokio::sync::RwLock<HashMap<String, DownloadStatus>>> {
    ACTIVE_DOWNLOADS.get_or_init(|| std::sync::Arc::new(tokio::sync::RwLock::new(HashMap::new())))
}

fn get_cancel_channels() -> &'static std::sync::Arc<tokio::sync::RwLock<HashMap<String, tokio::sync::watch::Sender<Stop>>>> {
    CANCEL_CHANNELS.get_or_init(|| std::sync::Arc::new(tokio::sync::RwLock::new(HashMap::new())))
}

static STATE_STORE: OnceLock<AppStateStore> = OnceLock::new();

pub(crate) fn get_state_store() -> &'static AppStateStore {
    STATE_STORE.get_or_init(|| {
        let db_path = storage::resolve_data_dir().join("app_state.sqlite");
        let store = AppStateStore::new(db_path);
        if let Err(e) = store.init_schema() {
            log::error!("[Storage] opening the database failed: {}", e);
        }
        store
    })
}

// ---------------------------------------------------------------------------------------------
// Hardware, search, corpus
// ---------------------------------------------------------------------------------------------

#[tauri::command(async)]
fn get_hardware_profile() -> Result<profiler::HardwareProfile, String> {
    profiler::probe_system_profile()
}

#[tauri::command]
async fn search_corpus(request: SearchRequest) -> Result<Vec<GroundedChunkResult>, String> {
    retrieval::search(retrieval::Search {
        query: &request.query,
        top_k: request.top_k,
        pinned_articles: &request.pinned_articles,
        restrict: request.restrict_to_pinned,
        notebook_id: request.notebook_id.as_deref(),
    })
    .await
}

#[tauri::command(async)]
fn search_titles(query: String, limit: Option<usize>) -> Result<Vec<String>, String> {
    match library::active() {
        Some(l) => l.index.search_titles(&query, limit.unwrap_or(8).min(200)),
        None => Ok(Vec::new()),
    }
}

#[tauri::command(async)]
fn get_corpus_stats() -> CorpusStats {
    CorpusStats { passages: library::active().map(|l| l.index.num_docs()).unwrap_or(0) }
}

/// Whether on-device semantic search (embedder + reranker) is set up, as shown in Models.
#[derive(Debug, Clone, Serialize, Default)]
pub struct SearchModelsStatus {
    pub embedder_installed: bool,
    pub reranker_installed: bool,
    /// The library's vectors were built by the installed embedder, so meaning-based search is on.
    pub semantic_search_active: bool,
    pub total_bytes: u64,
    pub is_installing: bool,
    pub progress_pct: f32,
    pub error: Option<String>,
}

static SEARCH_MODELS_INSTALL: std::sync::Mutex<Option<(bool, f32, Option<String>)>> = std::sync::Mutex::new(None);

#[tauri::command(async)]
fn get_search_models_status() -> SearchModelsStatus {
    use retrieval::encoders::{self, EMBEDDER, RERANKER};
    let embedder_installed = encoders::is_installed(&EMBEDDER);
    let (is_installing, progress_pct, error) = SEARCH_MODELS_INSTALL
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or((false, 0.0, None));
    SearchModelsStatus {
        embedder_installed,
        reranker_installed: encoders::is_installed(&RERANKER),
        semantic_search_active: embedder_installed && library::active().map(|l| l.vectors_match).unwrap_or(false),
        total_bytes: encoders::total_bytes(&EMBEDDER) + encoders::total_bytes(&RERANKER),
        is_installing,
        progress_pct,
        error,
    }
}

/// Tells the running search-model download to stop. Closed when none is running.
static SEARCH_MODELS_STOP: std::sync::Mutex<Option<tokio::sync::watch::Sender<bool>>> = std::sync::Mutex::new(None);

/// Download the embedder and reranker in the background. Poll `get_search_models_status`.
#[tauri::command]
fn install_search_models() {
    use retrieval::encoders::{self, EMBEDDER, RERANKER};
    let set = |v: (bool, f32, Option<String>)| *SEARCH_MODELS_INSTALL.lock().unwrap_or_else(|p| p.into_inner()) = Some(v);
    let (stop, stop_rx) = tokio::sync::watch::channel(false);
    {
        let mut state = SEARCH_MODELS_INSTALL.lock().unwrap_or_else(|p| p.into_inner());
        if matches!(*state, Some((true, _, _))) {
            return;
        }
        *state = Some((true, 0.0, None));
        *SEARCH_MODELS_STOP.lock().unwrap_or_else(|p| p.into_inner()) = Some(stop);
    }
    tauri::async_runtime::spawn(async move {
        let grand_total = (encoders::total_bytes(&EMBEDDER) + encoders::total_bytes(&RERANKER)).max(1);
        let mut offset = 0u64;
        for spec in [&EMBEDDER, &RERANKER] {
            let base = offset;
            let res = encoders::install(spec, stop_rx.clone(), |done, _| {
                set((true, ((base + done) as f32 / grand_total as f32 * 100.0).min(100.0), None));
            })
            .await;
            match res {
                Ok(true) => {}
                Ok(false) => return set((false, 0.0, None)),
                Err(e) => return set((false, 0.0, Some(e))),
            }
            offset += encoders::total_bytes(spec);
        }
        set((false, 100.0, None));
        sources::start_indexing();
    });
}

/// Stop the search-model download, keeping what's there. Returns once it has stopped.
#[tauri::command]
async fn pause_search_models() {
    let stop = SEARCH_MODELS_STOP.lock().unwrap_or_else(|p| p.into_inner()).take();
    if let Some(stop) = stop {
        let _ = stop.send(true);
        let _ = tokio::time::timeout(std::time::Duration::from_secs(10), stop.closed()).await;
    }
}

/// Join two consecutive windows of one section, dropping the words they share (the parser
/// overlaps windows by 50 words). Falls back to a paragraph break when they don't overlap.
fn merge_overlapping(prev: &str, next: &str) -> String {
    let a: Vec<&str> = prev.split_whitespace().collect();
    let b: Vec<&str> = next.split_whitespace().collect();
    let max = a.len().min(b.len()).min(200);
    for k in (1..=max).rev() {
        if a[a.len() - k..] == b[..k] {
            return format!("{} {}", prev.trim_end(), b[k..].join(" ")).trim_end().to_string();
        }
    }
    format!("{}\n\n{}", prev.trim_end(), next.trim_start())
}

/// A library the user can use or install, as shown in the library picker.
#[derive(Debug, Clone, Serialize)]
pub struct LibraryOption {
    pub id: String,
    pub title: String,
    pub description: String,
    pub passages: Option<u64>,
    pub is_installed: bool,
    pub is_active: bool,
    /// Installable: shipped inside the app, or a download location is configured.
    pub is_available: bool,
    /// Not available yet, but being worked on.
    pub coming_soon: bool,
    pub can_delete: bool,
    pub bytes: u64,
    /// Why an installed library can't be used, if it can't.
    pub problem: Option<String>,
}

fn library_options(active: Option<&library::Library>) -> Vec<LibraryOption> {
    let dir = storage::resolve_data_dir();
    let mut out: Vec<LibraryOption> = library::installed(&dir)
        .into_iter()
        .map(|l| {
            let is_active = active.map(|a| a.id == l.id).unwrap_or(false);
            LibraryOption {
                title: library::display_title(&l.id, l.info.as_ref()),
                description: match (library::find(&l.id), &l.info) {
                    (Some(c), _) => c.description.into(),
                    (None, Some(i)) => i.description.clone(),
                    (None, None) => "Built on this Mac".into(),
                },
                passages: l.info.as_ref().map(|i| i.passage_count).or_else(|| retrieval::encoders::read_manifest(&l.dir).map(|m| m.chunk_count)),
                is_installed: true,
                is_active,
                is_available: library::find(&l.id).map(library::is_available).unwrap_or(false),
                coming_soon: false,
                can_delete: !is_active && l.dir != dir,
                bytes: library::find(&l.id).map(|c| c.size).unwrap_or(0),
                problem: if is_active { None } else { library::damage(&l.dir) },
                id: l.id,
            }
        })
        .collect();
    for (at, c) in library::CATALOG.iter().enumerate() {
        if !out.iter().any(|l| l.id == c.id) {
            out.insert(at.min(out.len()), LibraryOption {
                id: c.id.into(),
                title: c.title.into(),
                description: c.description.into(),
                passages: None,
                is_installed: false,
                is_active: false,
                is_available: library::is_available(c),
                coming_soon: c.coming_soon && !library::is_available(c),
                can_delete: false,
                bytes: c.size,
                problem: None,
            });
        }
    }
    out
}

/// The library in use, the others on offer, and any install in progress.
#[derive(Debug, Clone, Serialize)]
pub struct LibraryStatus {
    pub installed: bool,
    /// `library.json` of the library in use; `None` for a locally built one.
    pub info: Option<library::LibraryInfo>,
    /// Title of the library in use.
    pub title: Option<String>,
    pub passages: u64,
    /// The library offered on first run.
    pub available_id: String,
    pub available_title: String,
    pub available_bytes: u64,
    /// Installable: shipped inside the app, or a download location is configured.
    pub available_downloadable: bool,
    /// Shipped inside the app, so installing it needs no download.
    pub available_bundled: bool,
    pub free_disk_bytes: Option<u64>,
    /// Set when a library is present but none can be opened.
    pub damaged: Option<String>,
    pub progress: library::InstallProgress,
    pub options: Vec<LibraryOption>,
}

#[tauri::command(async)]
fn get_library_status() -> LibraryStatus {
    let dir = storage::resolve_data_dir();
    let lib = &library::DEFAULT_LIBRARY;
    let active = library::active();
    let options = library_options(active.as_deref());
    LibraryStatus {
        installed: active.is_some(),
        info: active.as_ref().and_then(|l| l.info.clone()),
        title: active.as_ref().map(|l| l.title()),
        passages: active.as_ref().map(|l| l.index.num_docs()).unwrap_or(0),
        available_id: lib.id.into(),
        available_title: lib.title.into(),
        available_bytes: lib.size,
        available_downloadable: library::is_available(lib),
        available_bundled: library::bundled_archive(lib).is_some(),
        free_disk_bytes: library::free_disk_bytes(&dir),
        damaged: if active.is_none() { options.iter().find_map(|o| o.problem.clone()) } else { None },
        progress: library::progress(),
        options,
    }
}

/// Install a library (the small one by default) in the background. Poll `get_library_status`.
#[tauri::command]
fn install_library(id: Option<String>) -> Result<(), String> {
    let lib = library::find(id.as_deref().unwrap_or(library::DEFAULT_LIBRARY.id)).ok_or("Unknown library.")?;
    if library::is_busy() {
        return Ok(());
    }
    tauri::async_runtime::spawn(async move {
        if let Err(e) = library::install(lib).await {
            log::warn!("[Library] install failed: {}", e);
        }
    });
    Ok(())
}

/// Search this library from now on, in every chat.
#[tauri::command]
async fn select_library(id: String) -> Result<(), String> {
    let lib = tokio::task::spawn_blocking(move || library::select(&id)).await.map_err(|e| e.to_string())??;
    let _ = lib.vectors.table().await; // open the vector table now rather than on the next question
    Ok(())
}

#[tauri::command(async)]
fn delete_library(id: String) -> Result<(), String> {
    library::remove(&id)
}

#[tauri::command]
fn cancel_library_install() {
    library::cancel();
}

#[derive(Debug, Deserialize)]
pub struct ExportSource {
    pub index: u32,
    pub article_title: String,
    pub section_path: String,
    /// From the user's own documents, so not Wikipedia's to credit.
    #[serde(default)]
    pub own: bool,
}

/// Save a note as Markdown in ~/Downloads and reveal it in Finder. Cited passages are listed
/// under "Sources" with their Wikipedia revision links and licence, which CC BY-SA requires once
/// the text leaves the app. Returns the saved path.
#[tauri::command(async)]
fn export_markdown(title: String, content: String, sources: Vec<ExportSource>) -> Result<String, String> {
    let downloads = std::env::var_os("HOME")
        .map(|h| std::path::PathBuf::from(h).join("Downloads"))
        .filter(|p| p.is_dir())
        .ok_or("Couldn't find your Downloads folder.")?;
    let path = unique_path(&downloads, &safe_filename(&title), "md");
    std::fs::write(&path, export_document(&title, &content, &sources)).map_err(|e| format!("Saving failed: {}", e))?;
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg("-R").arg(&path).status();
    }
    Ok(path.to_string_lossy().into_owned())
}

fn export_document(title: &str, content: &str, sources: &[ExportSource]) -> String {
    let mut out = content.trim_end().to_string();
    if !out.starts_with("# ") {
        out = format!("# {}\n\n{}", title, out);
    }
    if sources.is_empty() {
        return out + "\n";
    }
    let mut sources: Vec<&ExportSource> = sources.iter().collect();
    sources.sort_by_key(|s| s.index);
    out.push_str("\n\n## Sources\n\n");
    for s in sources {
        let section = if s.section_path.is_empty() || s.section_path == "Lead Section" {
            String::new()
        } else {
            format!(", section “{}”", s.section_path)
        };
        if s.own {
            out.push_str(&format!("[{}] “{}”{}. Your own source.\n", s.index, s.article_title, section));
            continue;
        }
        match library::attribution_for(&s.article_title) {
            Some(a) => out.push_str(&format!(
                "[{}] Wikipedia contributors, “{}”{} (revision {}), {}. Adapted; licensed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).\n",
                s.index, s.article_title, section, a.revision_id, a.source_url
            )),
            None => out.push_str(&format!(
                "[{}] Wikipedia contributors, “{}”{}. Adapted; licensed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/).\n",
                s.index, s.article_title, section
            )),
        }
    }
    out
}

fn safe_filename(title: &str) -> String {
    let cleaned: String = title
        .chars()
        .map(|c| if c.is_alphanumeric() || " -_.,()'".contains(c) { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let cleaned = cleaned.trim_matches('.').chars().take(80).collect::<String>();
    if cleaned.is_empty() { "Untitled".into() } else { cleaned }
}

fn unique_path(dir: &std::path::Path, stem: &str, ext: &str) -> std::path::PathBuf {
    let first = dir.join(format!("{}.{}", stem, ext));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{} ({}).{}", stem, n, ext)))
        .find(|p| !p.exists())
        .unwrap_or(first)
}

/// Scale everything in the window, like a browser's zoom.
#[tauri::command]
fn set_zoom(webview: tauri::WebviewWindow, factor: f64) -> Result<(), String> {
    webview.set_zoom(factor.clamp(0.5, 3.0)).map_err(|e| e.to_string())
}

/// Open a source page, a licence or the project's GitHub page in the user's browser. Only these sites, so the webview can't
/// be used to open arbitrary URLs.
#[tauri::command]
fn open_external(app: tauri::AppHandle, url: String) -> Result<(), String> {
    const ALLOWED: [&str; 3] = [
        "https://en.wikipedia.org/",
        "https://creativecommons.org/",
        "https://github.com/Aanuszkiewicz/Alexandria/",
    ];
    if !ALLOWED.iter().any(|p| url.starts_with(p)) {
        return Err("That link can't be opened.".into());
    }
    #[allow(deprecated)]
    tauri_plugin_shell::ShellExt::shell(&app).open(url, None).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn get_full_article(title: String) -> Result<FullArticleRecord, String> {
    let hits = library::active()
        .and_then(|l| l.index.get_article_chunks_by_title(&title).ok())
        .unwrap_or_default();

    // Long sections are stored as overlapping windows; stitch consecutive windows back together.
    let mut sections: Vec<FullArticleSection> = Vec::new();
    for h in &hits {
        match sections.last_mut() {
            Some(last) if last.section_path == h.section_path => {
                last.text = merge_overlapping(&last.text, &h.text);
            }
            _ => sections.push(FullArticleSection { section_path: h.section_path.clone(), text: h.text.clone() }),
        }
    }
    let full_text = sections
        .iter()
        .map(|s| format!("## {}\n\n{}", if s.section_path.is_empty() { "Introduction" } else { &s.section_path }, s.text))
        .collect::<Vec<_>>()
        .join("\n\n");
    let title = hits.first().map(|h| h.article_title.clone()).unwrap_or(title);

    let attribution = library::attribution_for(&title);
    Ok(FullArticleRecord { found: !sections.is_empty(), title, sections, full_text, attribution })
}

// ---------------------------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ChatRequest {
    /// Chosen by the UI; pass it to `cancel_generation` to stop this answer.
    pub id: String,
    pub query: String,
    #[serde(default)]
    pub history: Vec<generation::ChatTurnMessage>,
    /// `None` → model-only answer. `Some(vec![])` → grounded mode found nothing.
    pub passages: Option<Vec<GroundedChunkResult>>,
    pub referenced_note: Option<generation::ReferencedNotePayload>,
    #[serde(default)]
    pub think: bool,
    /// The answer becomes a note in the notebook.
    #[serde(default)]
    pub as_note: bool,
}

/// Stream an answer. Errors are reported in-band as `{"t":"error"}` events so the UI can show
/// them inside the message instead of failing the whole call.
#[tauri::command]
async fn stream_chat(request: ChatRequest, on_event: tauri::ipc::Channel<String>) -> Result<(), String> {
    use futures::FutureExt;
    let ticket = generation::Request::begin(&request.id);
    // A panic while streaming would otherwise drop this command silently and leave the UI
    // waiting forever; report it in-band so the message ends with an error instead.
    let work = std::panic::AssertUnwindSafe(answer(&request, &on_event)).catch_unwind();
    let result = tokio::select! {
        _ = ticket.cancelled() => return Ok(()),
        r = work => r.unwrap_or_else(|_| Err("Something went wrong while writing this answer. Please try again.".into())),
    };
    if let Err(e) = result {
        log::error!("[Chat] {}", logging::clip(&e, 200));
        on_event.emit(StreamEvent::Error(e));
    }
    Ok(())
}

/// Write one answer, starting over where that saves it from failing: the user switched models,
/// the engine died or broke, or the prompt turned out too long for the model.
pub async fn answer(request: &ChatRequest, sink: &dyn EventSink) -> Result<(), String> {
    let _turn = generation::take_turn(sink).await;
    let mut engine_restarts = 0;
    let mut shrink = 0u32;
    loop {
        // On its own task: pressing Stop while a model loads must not abort the load.
        if sidecar::engine_status().state != "ready" {
            sink.emit(StreamEvent::Status("loading".into()));
        }
        let engine = tokio::spawn(sidecar::ensure_engine()).await.map_err(|e| e.to_string())??;
        sink.emit(StreamEvent::Status("writing".into()));
        if let Some(name) = engine.display_name() {
            sink.emit(StreamEvent::Model(name));
        }
        let (messages, opts, used) = prepare(request, &engine, shrink);
        sink.emit(StreamEvent::Context(used));
        let err = match engine.client().stream_chat(&messages, &opts, sink).await {
            Ok(_) => return Ok(()),
            Err(e) => e,
        };
        if engine.is_stale() {
            sink.emit(StreamEvent::Restart("model".into()));
        } else if generation::is_context_overflow(&err) {
            if shrink == 3 {
                return Err("This question is too long for the model to read at once. Try a shorter one, or attach the text instead.".into());
            }
            shrink += 1;
            sink.emit(StreamEvent::Restart("length".into()));
        } else if engine.model.is_some() && generation::is_engine_broken(&err) {
            log::warn!("[Chat] engine broke mid-answer (attempt {}): {}", engine_restarts + 1, logging::clip(&err, 200));
            if engine_restarts > 0 {
                let msg = "The model ran out of memory. Close other apps or choose a smaller model, then try again.";
                sidecar::discard_engine(engine.port, Some(msg)).await;
                return Err(msg.into());
            }
            engine_restarts += 1;
            sidecar::discard_engine(engine.port, None).await;
            sink.emit(StreamEvent::Restart("engine".into()));
        } else if engine.model.is_some() && engine_restarts == 0 && !sidecar::built_in_alive().await {
            engine_restarts += 1;
            log::warn!("[Chat] engine died mid-answer, restarting it: {}", err);
            sink.emit(StreamEvent::Restart("engine".into()));
        } else {
            return Err(err);
        }
    }
}

/// Build the prompt for `engine`'s model, keeping room for the answer. Each `shrink` step halves
/// what earlier messages and attachments may take up; the sources and the question always stay.
fn prepare(request: &ChatRequest, engine: &sidecar::EngineHandle, shrink: u32) -> (Vec<generation::ChatTurnMessage>, generation::GenerationOptions, generation::prompt::ContextUse) {
    let grounded = request.passages.as_ref().map(|p| !p.is_empty()).unwrap_or(false);
    let sources: Option<Vec<generation::prompt::PromptSource>> = request.passages.as_ref().map(|ps| {
        ps.iter()
            .enumerate()
            .map(|(i, p)| generation::prompt::PromptSource {
                index: i + 1,
                title: &p.article_title,
                section: &p.section_path,
                text: &p.text,
                own: p.source_id.is_some(),
            })
            .collect()
    });
    let attachment = request
        .referenced_note
        .as_ref()
        .map(|n| generation::prompt::Attachment { title: &n.title, content: &n.content });

    let (reasoning, family) = engine
        .model
        .as_ref()
        .map(|m| (m.reasoning, m.family.clone()))
        .unwrap_or((models::ReasoningMode::None, String::new()));
    let mut opts = generation::GenerationOptions::for_mode(grounded, request.think, reasoning, &family);
    if request.as_note {
        opts.max_tokens = opts.max_tokens.max(4096); // longer than an answer, and not saved if it's cut short
    }
    let window = engine.context_window() as usize;
    let limits = generation::prompt::Limits { window, reserve: (opts.max_tokens as usize).min(window / 2), shrink };
    let (messages, used) = generation::prompt::build_messages(&request.query, sources.as_deref(), attachment.as_ref(), &request.history, &limits, request.as_note);
    (messages, opts, used)
}

/// Whether the cited passages support one sentence of an answer.
#[tauri::command]
async fn check_sentence(request: generation::audit::AuditRequest) -> Result<bool, String> {
    let client = audit_client().await?;
    let ticket = generation::Request::begin(&request.id);
    tokio::select! {
        _ = ticket.cancelled() => Err("stopped".into()),
        r = generation::audit::check(&client, &request) => r.map_err(log_audit_error),
    }
}

/// A sentence corrected from its cited passages, or null if it can't be.
#[tauri::command]
async fn fix_sentence(request: generation::audit::AuditRequest) -> Result<Option<String>, String> {
    let client = audit_client().await?;
    let ticket = generation::Request::begin(&request.id);
    tokio::select! {
        _ = ticket.cancelled() => Err("stopped".into()),
        r = generation::audit::fix(&client, &request) => r.map_err(log_audit_error),
    }
}

fn log_audit_error(e: String) -> String {
    log::warn!("[Check] {}", logging::clip(&e, 200));
    e
}

/// The engine, if it's running a model that can check answers. Never loads one just for that.
async fn audit_client() -> Result<generation::LlamaClient, String> {
    use generation::audit;
    if sidecar::engine_status().state != "ready" {
        return Err(audit::NOT_READY.into());
    }
    let engine = sidecar::ensure_engine().await?;
    match &engine.model {
        Some(m) if audit::can_audit(&m.id) => Ok(engine.client()),
        _ => Err(audit::UNSUPPORTED.into()),
    }
}

#[tauri::command]
fn cancel_generation(id: String) {
    generation::cancel_generation(&id);
}

/// Push engine status changes to the UI as they happen.
#[tauri::command]
fn watch_engine(on_change: tauri::ipc::Channel<sidecar::EngineStatus>) {
    sidecar::watch_status(on_change);
}

#[tauri::command]
fn get_engine_status() -> sidecar::EngineStatus {
    sidecar::engine_status()
}

// ---------------------------------------------------------------------------------------------
// Notebooks, notes, pins, chats, settings
// ---------------------------------------------------------------------------------------------

#[tauri::command]
fn save_notebook_state(record: NotebookRecord) -> Result<(), String> {
    get_state_store().save_notebook(&record)
}

#[tauri::command]
fn load_notebook_state(id: String) -> Result<Option<NotebookRecord>, String> {
    get_state_store().get_notebook(&id)
}

#[tauri::command]
fn list_notebooks() -> Result<Vec<NotebookRecord>, String> {
    get_state_store().list_notebooks()
}

#[tauri::command]
fn delete_notebook(id: String) -> Result<(), String> {
    get_state_store().delete_notebook(&id)
}

#[tauri::command]
fn list_chat_threads(notebook_id: String) -> Result<Vec<ChatThreadRecord>, String> {
    get_state_store().list_chat_threads(&notebook_id)
}

#[tauri::command(async)]
fn list_all_chats() -> Result<Vec<storage::state::ChatSummary>, String> {
    get_state_store().list_all_chats()
}

#[tauri::command]
fn save_chat_thread(thread: ChatThreadRecord) -> Result<(), String> {
    get_state_store().save_chat_thread(&thread)
}

#[tauri::command]
fn delete_chat_thread(id: String) -> Result<(), String> {
    get_state_store().delete_chat_thread(&id)
}

#[tauri::command]
fn get_pinned_sources(notebook_id: String) -> Result<Vec<PinnedSourceRecord>, String> {
    get_state_store().list_pinned_sources(&notebook_id)
}

#[tauri::command]
fn add_pinned_source(notebook_id: String, title: String) -> Result<PinnedSourceRecord, String> {
    get_state_store().add_pinned_source(&notebook_id, &title)
}

#[tauri::command]
fn remove_pinned_source(id: String) -> Result<(), String> {
    get_state_store().remove_pinned_source(&id)
}

#[tauri::command]
fn list_project_notes(notebook_id: String) -> Result<Vec<ProjectNoteRecord>, String> {
    get_state_store().list_project_notes(&notebook_id)
}

#[tauri::command]
fn save_project_note(note: ProjectNoteRecord) -> Result<(), String> {
    get_state_store().save_project_note(&note)
}

#[tauri::command]
fn get_project_note(id: String) -> Result<Option<ProjectNoteRecord>, String> {
    get_state_store().get_project_note(&id)
}

#[tauri::command]
fn delete_project_note(id: String) -> Result<(), String> {
    get_state_store().delete_project_note(&id)
}

/// Add a document to a notebook. The file is the raw request body; `x-notebook` and `x-filename`
/// (percent-encoded) say what it is; `x-note` is the note it's a copy of, if it is one.
#[tauri::command]
async fn add_user_source(request: tauri::ipc::Request<'_>) -> Result<sources::UserSource, String> {
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_default();
    let (notebook, filename, note) = (header("x-notebook"), header("x-filename"), Some(header("x-note")).filter(|n| !n.is_empty()));
    let bytes: Vec<u8> = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        // Webviews that can't send binary fall back to a JSON array of bytes.
        tauri::ipc::InvokeBody::Json(v) => serde_json::from_value(v.clone()).map_err(|_| "The file couldn't be read.")?,
    };
    if notebook.is_empty() || filename.is_empty() {
        return Err("The file couldn't be read.".into());
    }
    let added = tokio::task::spawn_blocking(move || sources::add(get_state_store(), &notebook, &filename, &bytes, note.as_deref()))
        .await
        .map_err(|_| "That file couldn't be read.".to_string())??;
    sources::start_indexing();
    Ok(added)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        match (b[i], b.get(i + 1).copied().and_then(hex), b.get(i + 2).copied().and_then(hex)) {
            (b'%', Some(h), Some(l)) => {
                out.push((h * 16 + l) as u8);
                i += 3;
            }
            (c, ..) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command(async)]
fn list_user_sources(notebook_id: String) -> Result<Vec<sources::UserSource>, String> {
    sources::list(get_state_store(), &notebook_id)
}

#[tauri::command(async)]
fn delete_user_source(id: String) -> Result<(), String> {
    sources::remove(get_state_store(), &id)
}

/// An own source in full, in the same shape as a library article.
#[tauri::command(async)]
fn get_user_source(id: String) -> Result<FullArticleRecord, String> {
    let (title, sections) = sources::get(get_state_store(), &id)?.unwrap_or_default();
    let sections: Vec<FullArticleSection> =
        sections.into_iter().map(|s| FullArticleSection { section_path: s.section, text: s.text }).collect();
    let full_text = sections.iter().map(|s| format!("## {}\n\n{}", s.section_path, s.text)).collect::<Vec<_>>().join("\n\n");
    Ok(FullArticleRecord { found: !sections.is_empty(), title, sections, full_text, attribution: None })
}

/// A newer app version, if there is one. Contacts GitHub at most once a day, and never when the
/// user has turned the check off (`force` is the "Check now" button).
#[tauri::command]
async fn check_for_update(force: bool) -> Result<Option<updates::Update>, String> {
    updates::check(force).await
}

/// Text describing this installation and what it logged, for the user to read and send themselves.
#[tauri::command(async)]
fn get_problem_report() -> String {
    logging::report()
}

/// Record an unexpected error in the interface.
#[tauri::command]
fn log_ui_error(message: String) {
    log::error!("[UI] {}", logging::clip(&message, 300));
}

#[tauri::command]
fn get_setting(key: String) -> Result<Option<String>, String> {
    get_state_store().get_setting(&key)
}

#[tauri::command]
fn set_setting(key: String, value: String) -> Result<(), String> {
    get_state_store().set_setting(&key, &value)
}

// ---------------------------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------------------------

#[tauri::command]
async fn list_available_models() -> Result<Vec<ModelOption>, String> {
    let active_id = models::resolve_active_model().map(|m| m.id);
    let total_ram = profiler::probe_system_profile().map(|p| p.total_ram_gb).unwrap_or(16.0);
    let recommended = models::recommended_for_ram(total_ram);
    let downloads = get_active_downloads().read().await;

    Ok(models::catalog()
        .into_iter()
        .filter_map(|def| {
            let dl = downloads.get(&def.id);
            let is_downloaded = models::is_installed(&def) || dl.map(|d| d.is_complete).unwrap_or(false);
            if def.legacy && !is_downloaded {
                return None;
            }
            Some(ModelOption {
                is_active: active_id.as_deref() == Some(def.id.as_str()),
                is_recommended: def.id == recommended,
                is_downloading: dl.map(|d| d.is_downloading).unwrap_or(false),
                download_progress_pct: dl.map(|d| d.progress_pct),
                download_error: dl.and_then(|d| d.error.clone()),
                is_downloaded,
                def,
            })
        })
        .collect())
}

/// Report a failed download. The partial file stays: gigabytes aren't thrown away over a full disk
/// or a server error.
async fn fail_download(downloads: &tokio::sync::RwLock<HashMap<String, DownloadStatus>>, id: &str, err: String) {
    let mut guard = downloads.write().await;
    if let Some(st) = guard.get_mut(id) {
        st.is_downloading = false;
        st.error = Some(err);
    }
}

/// How one attempt at fetching a model ended.
enum ModelFetch {
    Done,
    Cancelled,
    /// Network trouble: the partial file is kept and the next attempt resumes from it.
    Retry(String),
    /// Not worth retrying (HTTP error, disk error, bad size).
    Fatal(String),
}

async fn told_to_stop(stop: &mut tokio::sync::watch::Receiver<Stop>) {
    if stop.wait_for(|s| *s != Stop::No).await.is_err() {
        std::future::pending::<()>().await;
    }
}

/// One attempt at downloading `url` into `part`, resuming from whatever `part` already holds.
async fn fetch_model_attempt(
    client: &reqwest::Client,
    url: &str,
    part: &std::path::Path,
    fallback_total: u64,
    downloads: &tokio::sync::RwLock<HashMap<String, DownloadStatus>>,
    id: &str,
    stop: &tokio::sync::watch::Receiver<Stop>,
) -> ModelFetch {
    use futures::StreamExt;
    use tokio::io::AsyncWriteExt;

    let mut stop = stop.clone();
    let mut have = tokio::fs::metadata(part).await.map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(url);
    if have > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={}-", have));
    }
    if fallback_total > 0 && have == fallback_total {
        return ModelFetch::Done; // stopped after the last byte, before it was checked
    }
    let res = tokio::select! {
        r = req.send() => r,
        _ = told_to_stop(&mut stop) => return ModelFetch::Cancelled,
    };
    let res = match res {
        Ok(r) => r,
        Err(e) => return ModelFetch::Retry(format!("Download failed: {}", e)),
    };
    let status = res.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        // The partial file is no use (bigger than the model, or the file changed): start over.
        let _ = tokio::fs::remove_file(part).await;
        return ModelFetch::Retry("Restarting download".into());
    }
    if status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return ModelFetch::Retry(format!("Download failed (HTTP {})", status));
    }
    if !status.is_success() {
        return ModelFetch::Fatal(format!("Download failed (HTTP {})", status));
    }
    let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT;
    if !resumed {
        have = 0; // The server ignored the range: start from the beginning.
    }
    let total = res.content_length().map(|n| have + n).unwrap_or(fallback_total);

    let mut file = match tokio::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(resumed)
        .truncate(!resumed)
        .open(part)
        .await
    {
        Ok(f) => f,
        Err(e) => return ModelFetch::Fatal(e.to_string()),
    };

    let mut stream = res.bytes_stream();
    let start_have = have;
    let start_time = std::time::Instant::now();
    let mut last_update = std::time::Instant::now() - std::time::Duration::from_secs(1);

    loop {
        let next = tokio::select! {
            // Stalled connections would otherwise hang forever.
            n = tokio::time::timeout(std::time::Duration::from_secs(60), stream.next()) => n,
            _ = told_to_stop(&mut stop) => {
                let _ = file.flush().await;
                return ModelFetch::Cancelled;
            }
        };
        let next = match next {
            Ok(n) => n,
            Err(_) => {
                let _ = file.flush().await;
                return ModelFetch::Retry("Download stalled (no data for 60 s)".into());
            }
        };
        let Some(chunk_res) = next else { break };
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                let _ = file.flush().await;
                return ModelFetch::Retry(format!("Connection lost ({})", e));
            }
        };
        if let Err(e) = file.write_all(&chunk).await {
            return ModelFetch::Fatal(e.to_string());
        }
        have += chunk.len() as u64;

        if last_update.elapsed() >= std::time::Duration::from_millis(400) {
            last_update = std::time::Instant::now();
            let elapsed_sec = start_time.elapsed().as_secs_f32().max(0.001);
            let mut guard = downloads.write().await;
            if let Some(st) = guard.get_mut(id) {
                st.bytes_downloaded = have;
                st.total_bytes = total;
                st.progress_pct = if total > 0 { (have as f32 / total as f32 * 100.0).min(100.0) } else { 0.0 };
                st.speed_mb_s = ((have - start_have) as f32 / 1_000_000.0) / elapsed_sec;
                st.error = None;
            }
        }
    }

    if let Err(e) = file.flush().await {
        return ModelFetch::Fatal(e.to_string());
    }
    drop(file);
    if total > 0 && have < total {
        return ModelFetch::Retry("Download ended early".into());
    }
    if total > 0 && have > total {
        let _ = tokio::fs::remove_file(part).await;
        return ModelFetch::Retry("Downloaded file was the wrong size; restarting".into());
    }
    ModelFetch::Done
}

#[tauri::command]
async fn download_model(model_id: String) -> Result<(), String> {
    let model = models::find(&model_id).ok_or_else(|| format!("Unknown model id: {}", model_id))?;

    let models_dir = models::models_dir();
    let _ = std::fs::create_dir_all(&models_dir);
    let target_path = models_dir.join(&model.filename);
    let part_path = models_dir.join(format!("{}.part", model.filename));

    if target_path.exists() {
        return Ok(());
    }

    let downloads = get_active_downloads();
    if model.sha256.is_empty() {
        return Err(format!("{} is no longer available to download.", model.name));
    }
    let default_bytes = model.size;
    let expected_sha = model.sha256.clone();
    let already = std::fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
    let needed = default_bytes.saturating_sub(already) + 500_000_000;
    if let Some(free) = library::free_disk_bytes(&models_dir).filter(|f| *f < needed) {
        return Err(format!(
            "Not enough disk space for {}: it needs {:.1} GB free and this Mac has {:.1} GB.",
            model.name,
            needed as f64 / 1e9,
            free as f64 / 1e9
        ));
    }
    let (stop_tx, stop_rx) = tokio::sync::watch::channel(Stop::No);
    {
        let mut guard = downloads.write().await;
        if guard.get(&model_id).map(|st| st.is_downloading).unwrap_or(false) {
            return Ok(());
        }
        guard.insert(model_id.clone(), DownloadStatus {
            model_id: model_id.clone(),
            bytes_downloaded: already,
            total_bytes: default_bytes,
            progress_pct: if default_bytes > 0 { (already as f32 / default_bytes as f32 * 100.0).min(100.0) } else { 0.0 },
            speed_mb_s: 0.0,
            is_downloading: true,
            is_complete: false,
            error: None,
        });
        get_cancel_channels().write().await.insert(model_id.clone(), stop_tx);
    }

    let mid = model_id.clone();
    let url = model.download_url.clone();
    let downloads_clone = downloads.clone();

    tokio::spawn(async move {
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(15))
            .build()
            .unwrap_or_default();

        // Multi-GB downloads over home Wi-Fi drop now and then: resume automatically a few
        // times before giving up, and keep the partial file so "Get" picks up where it stopped.
        const MAX_ATTEMPTS: u32 = 8;
        let mut attempt = 0;
        let mut mismatches = 0;
        loop {
            attempt += 1;
            match fetch_model_attempt(&client, &url, &part_path, default_bytes, &downloads_clone, &mid, &stop_rx).await {
                ModelFetch::Done => {
                    let file = part_path.clone();
                    let sha = tokio::task::spawn_blocking(move || library::sha256_file(&file)).await;
                    match sha.map_err(|e| e.to_string()).and_then(|r| r) {
                        // Cancelled while it was being checked.
                        Ok((_, sha)) if sha == expected_sha && *stop_rx.borrow() == Stop::No => break,
                        Ok((_, sha)) if sha == expected_sha => {}
                        Ok(_) => {
                            log::warn!("[Models] {} didn't match its published checksum", mid);
                            let _ = tokio::fs::remove_file(&part_path).await;
                            mismatches += 1;
                            // Once can be a partial file left by an older version: start clean.
                            if mismatches > 1 {
                                let msg = "The download didn't match its published checksum, so it was deleted. Please try again.";
                                return fail_download(&downloads_clone, &mid, msg.into()).await;
                            }
                        }
                        Err(e) => return fail_download(&downloads_clone, &mid, e).await,
                    }
                }
                ModelFetch::Cancelled => {
                    if *stop_rx.borrow() == Stop::Cancel {
                        let _ = tokio::fs::remove_file(&part_path).await;
                    }
                    downloads_clone.write().await.remove(&mid);
                    return;
                }
                ModelFetch::Fatal(e) => return fail_download(&downloads_clone, &mid, e).await,
                ModelFetch::Retry(e) => {
                    if attempt >= MAX_ATTEMPTS {
                        let msg = format!("{}. Click Get to resume where it left off.", e);
                        return fail_download(&downloads_clone, &mid, msg).await;
                    }
                    log::warn!("[Models] {} (attempt {}/{}), retrying", e, attempt, MAX_ATTEMPTS);
                    let wait = std::time::Duration::from_secs((2u64 << attempt.min(4)).min(30));
                    let mut rx = stop_rx.clone();
                    let _ = tokio::time::timeout(wait, told_to_stop(&mut rx)).await;
                }
            }
        }

        if let Err(e) = tokio::fs::rename(&part_path, &target_path).await {
            return fail_download(&downloads_clone, &mid, e.to_string()).await;
        }

        {
            let mut guard = downloads_clone.write().await;
            if let Some(st) = guard.get_mut(&mid) {
                st.bytes_downloaded = st.total_bytes;
                st.progress_pct = 100.0;
                st.is_downloading = false;
                st.is_complete = true;
                st.error = None;
            }
        }

        // If no installed model was chosen yet (e.g. this is the first one), choose this one.
        if !models::persisted_model_installed() {
            let _ = models::persist_active_model(&mid);
        }
        // The engine may be running a fallback while the chosen model was still downloading.
        // Now that it's on disk the UI shows it as in use, so make the engine match: reload
        // whenever the model it should run differs from the one it runs (or nothing runs).
        let status = sidecar::engine_status();
        let wanted = models::resolve_active_model().map(|m| m.id);
        let running = status.model_id.filter(|_| status.state == "ready" || status.state == "loading");
        if wanted.is_some() && wanted != running {
            sidecar::switch_engine();
        }
    });

    Ok(())
}

/// Stop a download; with `keep`, downloading it again resumes. Returns once it has stopped, so a new
/// download never writes to the same file as the old one.
#[tauri::command]
async fn cancel_model_download(model_id: String, keep: bool) -> Result<(), String> {
    let sender = get_cancel_channels().write().await.remove(&model_id);
    let running = sender.as_ref().map(|s| !s.is_closed()).unwrap_or(false);
    if let Some(sender) = sender.filter(|_| running) {
        let _ = sender.send(if keep { Stop::Pause } else { Stop::Cancel });
        let _ = tokio::time::timeout(std::time::Duration::from_secs(15), sender.closed()).await;
        return Ok(());
    }
    get_active_downloads().write().await.remove(&model_id);
    if let Some(model) = models::find(&model_id).filter(|_| !keep) {
        let _ = tokio::fs::remove_file(models::models_dir().join(format!("{}.part", model.filename))).await;
    }
    Ok(())
}

#[tauri::command]
async fn get_model_download_progress() -> Result<HashMap<String, DownloadStatus>, String> {
    Ok(get_active_downloads().read().await.clone())
}

#[tauri::command]
async fn delete_model(model_id: String) -> Result<(), String> {
    let model = models::find(&model_id).ok_or_else(|| format!("Unknown model id: {}", model_id))?;
    if models::resolve_active_model().map(|m| m.id == model_id).unwrap_or(false) {
        return Err("This model is in use. Switch to another model first.".into());
    }
    let target_path = models::models_dir().join(&model.filename);
    if target_path.exists() {
        tokio::fs::remove_file(&target_path).await.map_err(|e| e.to_string())?;
    }
    get_active_downloads().write().await.remove(&model_id);
    Ok(())
}

/// Use this model for every chat, old and new, from now on. Chats don't store a model, so there is
/// nothing to update per chat; answers being written start over on the new model.
#[tauri::command]
async fn switch_active_model(model_id: String) -> Result<String, String> {
    let model = models::find(&model_id).ok_or_else(|| format!("Unknown model id: {}", model_id))?;
    if !models::is_installed(&model) {
        return Err(format!("{} isn't downloaded yet.", model.name));
    }
    models::persist_active_model(&model_id)?;
    let running = sidecar::engine_status();
    if running.state != "ready" || running.model_id.as_deref() != Some(model_id.as_str()) {
        sidecar::switch_engine();
    }
    Ok(model.name)
}

#[tauri::command]
async fn check_inference_runners() -> Result<Vec<RunnerInfo>, String> {
    let status = sidecar::engine_status();
    let mut results = vec![RunnerInfo {
        name: "Built-in (llama.cpp)".into(),
        port: status.port.unwrap_or(0),
        is_online: status.state == "ready",
        latency_ms: None,
        active_model: if status.state == "ready" { status.model_name.clone() } else { None },
    }];

    for (name, port) in [("Ollama", 11434u16), ("LM Studio", 1234u16)] {
        let client = generation::LlamaClient::new(port);
        let start = std::time::Instant::now();
        let is_online = client.check_health().await;
        results.push(RunnerInfo {
            name: name.into(),
            port,
            is_online,
            latency_ms: is_online.then(|| start.elapsed().as_millis().max(1) as u64),
            active_model: if is_online { client.first_model_id().await } else { None },
        });
    }
    Ok(results)
}

fn is_app_url(url: &tauri::Url) -> bool {
    url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(debug_assertions) && url.host_str() == Some("localhost") && url.port() == Some(1420))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        // The window only ever shows the app. Links open in the browser (see `open_external`).
        .plugin(tauri::plugin::Builder::<tauri::Wry>::new("stay").on_navigation(|_, url| is_app_url(url)).build())
        .setup(|app| {
            {
                use tauri::Manager;
                if let Ok(dir) = app.path().resource_dir() {
                    library::set_resource_dir(dir);
                }
            }
            // Release builds keep everything in the per-user app data directory; debug builds
            // use the repo's `data/` (see `storage::resolve_data_dir`).
            if !cfg!(debug_assertions) {
                use tauri::Manager;
                match app.path().app_data_dir() {
                    Ok(dir) => {
                        let dir = storage::init_data_dir(dir);
                        log::info!("[Storage] data directory: {}", dir.display());
                    }
                    Err(e) => log::warn!("[Storage] no app data directory ({}); using fallback", e),
                }
            }
            logging::init();
            // Open the library and load the search encoders (if installed) so the first search doesn't pay for it.
            tauri::async_runtime::spawn(async {
                let lib = tokio::task::spawn_blocking(|| {
                    let lib = library::active();
                    retrieval::encoders::warm_up();
                    lib
                });
                if let Ok(Some(lib)) = lib.await {
                    let _ = lib.vectors.table().await;
                }
                sources::start_indexing();
            });
            // Load the selected model in the background so the first question is fast.
            tauri::async_runtime::spawn(async {
                if let Err(e) = sidecar::ensure_engine().await {
                    log::info!("[Sidecar] startup: {}", e);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_hardware_profile,
            search_corpus,
            search_titles,
            get_corpus_stats,
            get_search_models_status,
            install_search_models,
            pause_search_models,
            get_library_status,
            install_library,
            select_library,
            delete_library,
            cancel_library_install,
            open_external,
            set_zoom,
            export_markdown,
            get_full_article,
            stream_chat,
            check_sentence,
            fix_sentence,
            cancel_generation,
            get_engine_status,
            watch_engine,
            save_notebook_state,
            load_notebook_state,
            list_notebooks,
            delete_notebook,
            list_chat_threads,
            list_all_chats,
            save_chat_thread,
            add_user_source,
            list_user_sources,
            delete_user_source,
            get_user_source,
            delete_chat_thread,
            get_pinned_sources,
            add_pinned_source,
            remove_pinned_source,
            list_project_notes,
            save_project_note,
            get_project_note,
            delete_project_note,
            check_for_update,
            get_problem_report,
            log_ui_error,
            get_setting,
            set_setting,
            list_available_models,
            check_inference_runners,
            switch_active_model,
            download_model,
            cancel_model_download,
            get_model_download_progress,
            delete_model
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_handle, event| {
        if let tauri::RunEvent::Exit = event {
            // The normal way out. If we never get here (crash, SIGKILL), the leash in `sidecar`
            // stops the engine instead. Everything else runs inside this process.
            sidecar::shutdown_now();
        }
    });
}

#[cfg(test)]
mod article_tests {
    use super::merge_overlapping;

    #[test]
    fn the_window_stays_on_the_app() {
        let ok = |u: &str| super::is_app_url(&u.parse().unwrap());
        assert!(ok("tauri://localhost/index.html"));
        assert!(!ok("https://example.com/") && !ok("file:///Users/x/report.pdf") && !ok("http://localhost:8080/"));
    }

    #[test]
    fn export_adds_title_and_sorted_sources() {
        let srcs = vec![
            super::ExportSource { index: 2, article_title: "Zzz unknown".into(), section_path: "History".into(), own: false },
            super::ExportSource { index: 1, article_title: "Yyy unknown".into(), section_path: "Lead Section".into(), own: false },
            super::ExportSource { index: 3, article_title: "Report".into(), section_path: "Page 4".into(), own: true },
        ];
        let doc = super::export_document("My note", "Body [1] and [2].", &srcs);
        assert!(doc.starts_with("# My note\n\nBody"));
        let i1 = doc.find("[1] Wikipedia contributors, “Yyy unknown”.").unwrap();
        let i2 = doc.find("[2] Wikipedia contributors, “Zzz unknown”, section “History”").unwrap();
        assert!(i1 < i2);
        assert!(doc.contains("[3] “Report”, section “Page 4”. Your own source."));
        assert!(doc.contains("CC BY-SA 4.0"));
        assert_eq!(super::safe_filename("a/b: c?"), "a b c");
        assert_eq!(super::safe_filename("..."), "Untitled");
    }

    #[test]
    fn overlapping_windows_merge_without_repeats() {
        assert_eq!(merge_overlapping("a b c d e", "d e f g"), "a b c d e f g");
        assert_eq!(merge_overlapping("one two", "three four"), "one two\n\nthree four");
        assert_eq!(merge_overlapping("x y", "x y"), "x y");
    }
}

/// Whole answers against the installed models. Slow; needs two downloaded models:
/// `cargo test --lib answer_tests -- --ignored --nocapture`
#[cfg(test)]
mod answer_tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    #[derive(Clone, Default)]
    struct Log(Arc<Mutex<Vec<(Instant, StreamEvent)>>>);
    impl EventSink for Log {
        fn emit(&self, ev: StreamEvent) {
            self.0.lock().unwrap().push((Instant::now(), ev));
        }
    }
    impl Log {
        fn tokens(&self) -> usize {
            self.0.lock().unwrap().iter().filter(|(_, e)| matches!(e, StreamEvent::Token(_))).count()
        }
        fn models(&self) -> Vec<String> {
            self.0.lock().unwrap().iter().filter_map(|(_, e)| if let StreamEvent::Model(m) = e { Some(m.clone()) } else { None }).collect()
        }
        fn restarts(&self) -> Vec<String> {
            self.0.lock().unwrap().iter().filter_map(|(_, e)| if let StreamEvent::Restart(r) = e { Some(r.clone()) } else { None }).collect()
        }
        async fn wait_for_tokens(&self, n: usize) {
            for _ in 0..1200 {
                if self.tokens() >= n {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("no answer started");
        }
    }

    fn ask(query: &str) -> ChatRequest {
        ChatRequest { id: query.into(), query: query.into(), history: vec![], passages: None, referenced_note: None, think: false, as_note: false }
    }

    /// Real search, real model: a requested note, at the end of a chat too long to send whole, with
    /// an attachment too long to read whole.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn a_note_from_a_long_chat_fits_and_cites() {
        let topic = "the Colosseum in Rome";
        let passages = search_corpus(serde_json::from_value(serde_json::json!({
            "query": topic, "top_k": 6, "pinned_articles": [], "restrict_to_pinned": false, "notebook_id": null
        })).unwrap()).await.unwrap();
        assert!(!passages.is_empty(), "needs the library");
        let count = passages.len();
        let turn = |role: &str, content: String| generation::ChatTurnMessage { role: role.into(), content };
        let history = (0..30)
            .flat_map(|i| [turn("user", format!("Tell me about Roman building number {i}")), turn("assistant", "It was built of brick and stone, and repaired many times. ".repeat(60))])
            .collect();
        let request = ChatRequest {
            history,
            passages: Some(passages),
            referenced_note: Some(generation::ReferencedNotePayload { title: "Trip diary".into(), content: "We walked along the river and had lunch.\n\n".repeat(4000) }),
            as_note: true,
            ..ask("Create a note on the Colosseum in Rome")
        };
        let log = Log::default();
        answer(&request, &log).await.unwrap();
        let events = log.0.lock().unwrap();
        let text: String = events.iter().filter_map(|(_, e)| if let StreamEvent::Token(t) = e { Some(t.as_str()) } else { None }).collect();
        let used = events.iter().find_map(|(_, e)| if let StreamEvent::Context(u) = e { Some(u.clone()) } else { None }).unwrap();
        let (prompt, written) = events.iter().find_map(|(_, e)| if let StreamEvent::Usage { prompt, answer } = e { Some((*prompt as usize, *answer)) } else { None }).unwrap();
        let at = |f: fn(&StreamEvent) -> bool| events.iter().find(|(_, e)| f(e)).map(|(t, _)| *t).unwrap();
        let reading = at(|e| matches!(e, StreamEvent::Token(_))) - at(|e| matches!(e, StreamEvent::Context(_)));
        println!("prompt {prompt} of {}, answer {written}, {} messages left out, first word after {reading:?}\n{text}", used.window, used.messages_left_out);
        assert!(used.attachment_shortened && used.messages_left_out > 0 && used.history > 0);
        assert!(prompt + used.reserved <= used.window && prompt <= 9000);
        assert!(!events.iter().any(|(_, e)| matches!(e, StreamEvent::Length(_) | StreamEvent::Restart(_))), "cut short or restarted");
        assert!((1..=count).any(|n| text.contains(&format!("[{n}]"))), "no citations");
        assert!(text.contains("## "), "no headings");
        let opening = text.trim_start().to_lowercase();
        assert!(!["sure", "here is", "here's", "certainly", "of course", "i've", "i have"].iter().any(|p| opening.starts_with(p)), "chatty opening");
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn a_wrong_sentence_is_caught_and_corrected() {
        use generation::audit::{check, fix, AuditRequest, AuditSource};
        let claim = |claim: &str| AuditRequest {
            id: "check".into(),
            claim: claim.into(),
            sources: vec![AuditSource {
                title: "Fall of Constantinople".into(),
                section: "Lead Section".into(),
                text: "Constantinople was captured by the Ottoman Empire on 29 May 1453 after a 53-day siege. The Ottoman Army was commanded by Sultan Mehmed II.".into(),
            }],
        };
        let client = sidecar::ensure_engine().await.unwrap().client();
        assert!(check(&client, &claim("Mehmed II led the siege of Constantinople.")).await.unwrap());
        for (wrong, right) in [("Constantinople fell on 29 May 1463.", "1453"), ("The siege was led by Sultan Murad II.", "Mehmed II")] {
            assert!(!check(&client, &claim(wrong)).await.unwrap(), "{wrong}");
            let fixed = fix(&client, &claim(wrong)).await.unwrap().expect("no correction");
            println!("{wrong} -> {fixed}");
            assert!(fixed.contains(right));
        }
        assert_eq!(fix(&client, &claim("The city had 12 aqueducts.")).await.unwrap(), None);
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn a_note_the_library_cannot_support_says_so_in_one_line() {
        let log = Log::default();
        answer(&ChatRequest { passages: Some(vec![]), as_note: true, ..ask("Create a note on sourdough starters") }, &log).await.unwrap();
        let text: String = log.0.lock().unwrap().iter().filter_map(|(_, e)| if let StreamEvent::Token(t) = e { Some(t.clone()) } else { None }).collect();
        println!("{text}");
        assert!(!log.0.lock().unwrap().iter().any(|(_, e)| matches!(e, StreamEvent::Length(_))), "cut short");
        assert!(text.trim_start().starts_with("*From general knowledge"));
        assert!(text.contains("## ") && !text.to_lowercase().contains("nothing in your library"));
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn answers_survive_model_switches_and_engine_crashes() {
        let original = models::resolve_active_model().map(|m| m.id);
        let other = models::catalog()
            .into_iter()
            .find(|m| Some(&m.id) != original.as_ref() && models::is_installed(m))
            .expect("needs a second downloaded model");
        sidecar::ensure_engine().await.unwrap();

        // Switching mid-answer: starts over on the new model instead of failing.
        let log = Log::default();
        let (l, started) = (log.clone(), Instant::now());
        let task = tokio::spawn(async move { answer(&ask("Describe the city of Rome in three sentences."), &l).await });
        log.wait_for_tokens(5).await;
        println!("first words after {:?}", log.0.lock().unwrap().iter().find(|(_, e)| matches!(e, StreamEvent::Token(_))).unwrap().0 - started);
        let switched = Instant::now();
        switch_active_model(other.id.clone()).await.unwrap();
        let result = task.await.unwrap();
        println!("switch to finished answer: {:?}; models {:?}", switched.elapsed(), log.models());
        if let Some(id) = &original {
            models::persist_active_model(id).unwrap();
        }
        result.unwrap();
        assert_eq!(log.restarts(), ["model"]);
        assert_eq!(log.models().last(), Some(&other.name));

        // The engine crashing mid-answer: restarted once, and the answer completes.
        let log = Log::default();
        let l = log.clone();
        let task = tokio::spawn(async move { answer(&ask("Describe the city of Paris in three sentences."), &l).await });
        log.wait_for_tokens(5).await;
        sidecar::crash_for_test();
        let result = task.await.unwrap();
        println!("after crash: {:?} {:?}", log.restarts(), result);
        result.unwrap();
        assert_eq!(log.restarts(), ["engine"]);
        sidecar::shutdown_now();
    }
}

/// Needs the network and `ALEXANDRIA_DATA_DIR` pointing at a scratch folder whose `models/` holds
/// a `.part` file for the model named in `DOWNLOAD_TEST_MODEL`:
/// `cargo test --lib download_tests -- --ignored --nocapture`
#[cfg(test)]
mod download_tests {
    use super::*;

    async fn until(mut done: impl FnMut() -> bool) {
        for _ in 0..600 {
            if done() {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("nothing happened for 30 s");
    }

    /// Downloads a few MB. Needs only an empty `ALEXANDRIA_DATA_DIR`.
    #[tokio::test]
    #[ignore]
    async fn pausing_keeps_the_partial_file_and_cancelling_removes_it() {
        const MB: u64 = 1_000_000;
        let model = models::find("qwen3.5-4b").unwrap();
        let part = models::models_dir().join(format!("{}.part", model.filename));
        let size = |p: &std::path::Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);

        download_model(model.id.clone()).await.unwrap();
        until(|| size(&part) > 3 * MB).await;
        cancel_model_download(model.id.clone(), true).await.unwrap();
        let paused = size(&part);
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        assert!(paused > 3 * MB && size(&part) == paused, "still writing after pause");

        download_model(model.id.clone()).await.unwrap();
        until(|| size(&part) > paused + MB).await;
        // Cancel and start again at once: one writer, from nothing.
        cancel_model_download(model.id.clone(), false).await.unwrap();
        assert!(!part.exists());
        download_model(model.id.clone()).await.unwrap();
        until(|| size(&part) > MB).await;
        cancel_model_download(model.id.clone(), false).await.unwrap();
        assert!(!part.exists() && get_active_downloads().read().await.is_empty());

        use retrieval::encoders::{self, EMBEDDER};
        let partial = || {
            let files = std::fs::read_dir(encoders::spec_dir(&EMBEDDER)).map(|d| d.flatten().collect::<Vec<_>>()).unwrap_or_default();
            files.iter().filter(|f| f.path().extension().map(|e| e == "part").unwrap_or(false)).map(|f| size(&f.path())).sum::<u64>()
        };
        install_search_models();
        until(|| partial() > 3 * MB).await;
        pause_search_models().await;
        let paused = partial();
        assert!(paused > 3 * MB && !get_search_models_status().is_installing);
        install_search_models();
        until(|| partial() > paused + MB).await;
        pause_search_models().await;
    }

    #[tokio::test]
    #[ignore]
    async fn resumed_download_is_verified() {
        let id = std::env::var("DOWNLOAD_TEST_MODEL").unwrap();
        let model = models::find(&id).unwrap();
        let part = models::models_dir().join(format!("{}.part", model.filename));
        let before = std::fs::metadata(&part).unwrap().len();
        let started = std::time::Instant::now();
        download_model(id.clone()).await.unwrap();
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            let st = get_active_downloads().read().await.get(&id).cloned().unwrap();
            let now = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
            if st.is_complete || st.error.is_some() || now + 1_000_000 < before {
                println!("after {:?}: complete={} error={:?} installed={} part {} -> {}", started.elapsed(), st.is_complete, st.error, models::is_installed(&model), before, now);
                cancel_model_download(id, false).await.unwrap();
                break;
            }
            assert!(started.elapsed().as_secs() < 100, "stuck: {:?}", st);
        }
    }
}
