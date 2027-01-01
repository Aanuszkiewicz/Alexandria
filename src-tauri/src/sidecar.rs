//! The local model engine: one `llama-server` child process and its lifecycle.
//!
//! **Nothing we start outlives the app.** Three layers, strongest first:
//! 1. *Leash* ([`ServerProcess::spawn`]): each server is started with a watcher that blocks on a
//!    pipe only this process holds. When the app goes away for any reason (quit, crash, panic,
//!    SIGKILL, logout) the kernel closes the pipe and the watcher kills the server.
//! 2. [`shutdown_now`]: on a normal exit, kill it directly and wait for it to be gone. Never
//!    waits for a model that is still loading.
//! 3. [`reap_orphaned_server`]: at startup, stop leftovers from builds that predate the leash.

use std::io::Write;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

pub const DEFAULT_LLAMA_PORT: u16 = 8080;

/// Starts the watcher, then *becomes* the server (`exec` keeps the pid, so the pid we hold is the
/// server's, and there is no moment when the server runs without its watcher).
/// `$1` = library dir, rest = server command line. stdin = the leash: EOF means the app is gone;
/// a line means "already stopped, stand down". The `ps` check guards against a reused pid.
/// DYLD_* is set here because macOS strips it when launching /bin/sh.
const LEASH_SCRIPT: &str = r#"
exec 3<&0 </dev/null
( if ! read -r _ <&3; then
    case "$(ps -o command= -p $$)" in *llama-server*) kill -9 $$ ;; esac
  fi ) >/dev/null 2>&1 &
exec 3<&-
export DYLD_LIBRARY_PATH="$1"
shift
exec "$@"
"#;

/// A leashed `llama-server`. Killed on drop.
pub struct ServerProcess {
    inner: Mutex<(Child, Option<ChildStdin>)>,
    pid: u32,
    epoch: u64,
}

/// Every server started and not yet dropped, so exit and model switches can stop them without
/// waiting for the engine lock (held for as long as a model takes to load).
static LIVE: Mutex<Vec<Weak<ServerProcess>>> = Mutex::new(Vec::new());
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);
/// Bumped whenever the engine must be replaced (model switch). Loads and answers started under an
/// older epoch are abandoned and redone with the current model.
static EPOCH: AtomicU64 = AtomicU64::new(0);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl ServerProcess {
    /// Start `binary args…` on a leash.
    pub fn spawn(binary: &Path, args: &[String], key: &str, log: Option<&Path>, epoch: u64) -> Result<Arc<Self>, String> {
        let dir = binary.parent().ok_or("llama-server has no parent directory")?;
        let mut cmd = Command::new("/bin/sh");
        cmd.arg("-c").arg(LEASH_SCRIPT).arg("llama-leash").arg(dir).arg(binary).args(args);
        // In the environment, not the arguments, which every user on this Mac can list.
        cmd.env("LLAMA_API_KEY", key);
        cmd.current_dir(dir).stdin(Stdio::piped());
        match log.map(|p| std::fs::File::create(p).and_then(|f| f.try_clone().map(|g| (f, g)))) {
            Some(Ok((out, err))) => cmd.stdout(out).stderr(err),
            _ => cmd.stdout(Stdio::null()).stderr(Stdio::null()),
        };
        // Held across the check, spawn and registration: a server can't slip in after shutdown.
        let mut live = lock(&LIVE);
        if SHUTTING_DOWN.load(Ordering::SeqCst) {
            return Err("Alexandria is closing.".into());
        }
        let mut child = cmd.spawn().map_err(|e| format!("Couldn't start {}: {}", binary.display(), e))?;
        let leash = child.stdin.take();
        let proc = Arc::new(Self { pid: child.id(), epoch, inner: Mutex::new((child, leash)) });
        live.retain(|w| w.strong_count() > 0);
        live.push(Arc::downgrade(&proc));
        Ok(proc)
    }

    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn is_alive(&self) -> bool {
        matches!(lock(&self.inner).0.try_wait(), Ok(None))
    }

    /// SIGKILL and wait (normally a few ms) until it's gone, so its memory is free again.
    pub fn kill(&self) {
        let mut g = lock(&self.inner);
        let _ = g.0.kill();
        let deadline = Instant::now() + Duration::from_secs(3);
        while matches!(g.0.try_wait(), Ok(None)) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(5));
        }
        if let Some(mut leash) = g.1.take() {
            let _ = leash.write_all(b"\n"); // tell the watcher to stand down
        }
    }
}

impl Drop for ServerProcess {
    fn drop(&mut self) {
        self.kill();
    }
}

/// Kill servers started before `epoch`.
fn kill_live(epoch: u64) {
    let procs: Vec<_> = lock(&LIVE).iter().filter_map(Weak::upgrade).filter(|p| p.epoch < epoch).collect();
    for p in procs {
        p.kill();
    }
}

/// Stop every server now and refuse to start more. Called on app exit; doesn't take the engine
/// lock, so quitting while a model loads is immediate.
pub fn shutdown_now() {
    SHUTTING_DOWN.store(true, Ordering::SeqCst);
    kill_live(u64::MAX);
}

/// Kill the engine behind the app's back, as a crash would.
#[cfg(test)]
pub fn crash_for_test() {
    kill_live(u64::MAX);
}

pub static SUPERVISOR: tokio::sync::Mutex<Option<LlamaServerSupervisor>> = tokio::sync::Mutex::const_new(None);

/// The running engine. See [[llama-server-supervisor]].
pub struct LlamaServerSupervisor {
    process: Arc<ServerProcess>,
    pub port: u16,
    key: String,
    /// Catalog id of the loaded model.
    pub model_id: String,
}

/// A new secret for each server. Any web page can send requests to a port on this Mac; without the
/// key the server answers none of them.
fn new_key() -> Result<String, String> {
    use std::io::Read;
    let mut bytes = [0u8; 32];
    std::fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut bytes))
        .map_err(|e| format!("Couldn't create the model engine's key: {}", e))?;
    Ok(bytes.iter().map(|b| format!("{:02x}", b)).collect())
}

impl LlamaServerSupervisor {
    /// An unused loopback TCP port.
    pub fn find_available_port() -> u16 {
        TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .map(|addr| addr.port())
            .unwrap_or(DEFAULT_LLAMA_PORT)
    }

    /// Start the server with `model_path` and wait until it can answer.
    pub async fn start(binary: &Path, model_path: &Path, model_id: &str, ctx_size: u32, epoch: u64) -> Result<Self, String> {
        let port = Self::find_available_port();
        let key = new_key()?;
        let binary = std::fs::canonicalize(binary).unwrap_or_else(|_| binary.to_path_buf());
        let model = std::fs::canonicalize(model_path).unwrap_or_else(|_| model_path.to_path_buf());
        let model = model.to_str().ok_or("The model's path is not valid UTF-8")?;
        let args: Vec<String> = [
            "--host", "127.0.0.1",
            "--model", model,
            "--port", &port.to_string(),
            "--n-gpu-layers", "999",
            "--ctx-size", &ctx_size.to_string(),
            "--parallel", "1",
            "--jinja",
            // Put chain-of-thought in `reasoning_content` instead of inline <think> tags.
            "--reasoning-format", "deepseek",
            // Only the app talks to it: no web page, no status pages, no other origin.
            "--no-ui",
            "--no-slots",
            "--cors-origins", "localhost",
            "--no-cors-credentials",
        ]
        .iter()
        .map(|s| s.to_string())
        .collect();
        // Keep the last run's output for diagnosing load failures.
        let log = crate::storage::resolve_data_dir().join("llama-server.log");
        let process = ServerProcess::spawn(&binary, &args, &key, Some(&log), epoch)?;
        // Large models (17–22 GB) can take a couple of minutes to map from a cold disk.
        Self::wait_until_healthy(port, Duration::from_secs(180), || process.is_alive()).await?;
        Ok(Self { process, port, key, model_id: model_id.into() })
    }

    /// Poll `/health` until it reports ready. Fails at once if `alive` turns false, rather than
    /// waiting out the timeout for a server that has already died.
    pub async fn wait_until_healthy(port: u16, timeout: Duration, alive: impl Fn() -> bool) -> Result<(), String> {
        let start = Instant::now();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(600))
            .no_proxy()
            .build()
            .map_err(|e| format!("Failed building HTTP client: {}", e))?;
        let url = format!("http://127.0.0.1:{}/health", port);
        while start.elapsed() < timeout {
            if !alive() {
                return Err("it stopped while loading. This Mac may not have enough free memory for it right now.".into());
            }
            if let Ok(res) = client.get(&url).send().await {
                if res.status().is_success() {
                    return Ok(());
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Err(format!("it didn't become ready within {} seconds.", timeout.as_secs()))
    }

    pub fn is_alive(&self) -> bool {
        self.process.is_alive()
    }
}

/// Locate the `llama-server` binary.
///
/// Release: the copy bundled next to the app executable (`Contents/MacOS/llama-server`, with its
/// dylibs beside it), then `<data dir>/bin`. Debug: `<data dir>/bin` first, because the copy Tauri
/// places in `target/` during `tauri dev` has no dylibs next to it.
fn server_binary_candidates() -> Vec<PathBuf> {
    let name = if cfg!(windows) { "llama-server.exe" } else { "llama-server" };
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join(name)));
    let data_bin = crate::storage::resolve_data_dir().join("bin").join(name);

    let candidates: Vec<PathBuf> = if cfg!(debug_assertions) {
        [Some(data_bin), bundled].into_iter().flatten().collect()
    } else {
        [bundled, Some(data_bin)].into_iter().flatten().collect()
    };
    candidates
}

/// Locate the `llama-server` binary: the first of [`server_binary_candidates`] that exists.
pub fn resolve_server_binary() -> Option<PathBuf> {
    server_binary_candidates()
        .into_iter()
        .find(|p| p.exists())
        .map(|p| std::fs::canonicalize(&p).unwrap_or(p))
}

// ---------------------------------------------------------------------------------------------
// Engine status + lifecycle
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, serde::Serialize, Default)]
pub struct EngineStatus {
    /// "idle" | "loading" | "ready" | "external" | "no_model" | "error"
    pub state: String,
    pub model_id: Option<String>,
    pub model_name: Option<String>,
    /// For external runners: "Ollama", "LM Studio", "llama-server".
    pub runner: Option<String>,
    pub port: Option<u16>,
    pub context_window: Option<u32>,
    /// How the loaded model handles thinking (unknown for external runners).
    pub reasoning: Option<crate::models::ReasoningMode>,
    pub error: Option<String>,
}

static STATUS: std::sync::RwLock<Option<EngineStatus>> = std::sync::RwLock::new(None);

/// The UI's subscription to status changes, so a switch shows at once instead of at the next poll.
static WATCHER: Mutex<Option<tauri::ipc::Channel<EngineStatus>>> = Mutex::new(None);

pub fn watch_status(channel: tauri::ipc::Channel<EngineStatus>) {
    let _ = channel.send(engine_status());
    *lock(&WATCHER) = Some(channel);
}

fn set_status(st: EngineStatus) {
    if let Ok(mut g) = STATUS.write() {
        *g = Some(st.clone());
    }
    if let Some(ch) = lock(&WATCHER).as_ref() {
        let _ = ch.send(st);
    }
}

fn model_status(state: &str, def: &crate::models::ModelDefinition) -> EngineStatus {
    EngineStatus {
        state: state.into(),
        model_id: Some(def.id.clone()),
        model_name: Some(def.name.clone()),
        context_window: Some(def.context_window),
        reasoning: Some(def.reasoning),
        ..Default::default()
    }
}

pub fn engine_status() -> EngineStatus {
    STATUS
        .read()
        .ok()
        .and_then(|g| g.clone())
        .unwrap_or(EngineStatus { state: "idle".into(), ..Default::default() })
}

/// What a request should talk to.
#[derive(Debug, Clone)]
pub struct EngineHandle {
    pub port: u16,
    pub model: Option<crate::models::ModelDefinition>,
    /// Model id to send to external runners (Ollama requires one).
    pub external_model: Option<String>,
    /// Our own server's key.
    key: Option<String>,
    epoch: u64,
}

impl EngineHandle {
    pub fn client(&self) -> crate::generation::LlamaClient {
        crate::generation::LlamaClient::new(self.port).with_model(self.external_model.clone()).with_key(self.key.clone())
    }
    pub fn context_window(&self) -> u32 {
        self.model.as_ref().map(|m| m.context_window).unwrap_or(8192)
    }
    /// True once the user has switched models since this handle was issued.
    pub fn is_stale(&self) -> bool {
        self.epoch != EPOCH.load(Ordering::SeqCst)
    }
    /// Name shown next to an answer.
    pub fn display_name(&self) -> Option<String> {
        self.model.as_ref().map(|m| m.name.clone()).or_else(|| self.external_model.clone())
    }
}

/// True when our own server is loaded and its process is running.
pub async fn built_in_alive() -> bool {
    SUPERVISOR.lock().await.as_ref().map(|s| s.is_alive()).unwrap_or(false)
}

/// Stop the engine on `port` after it broke, so that the next question starts a new one. Does
/// nothing if it has been replaced already. `error` is what the UI shows until then.
pub async fn discard_engine(port: u16, error: Option<&str>) {
    let mut guard = SUPERVISOR.lock().await;
    let Some(broken) = guard.take_if(|s| s.port == port) else { return };
    let model = crate::models::find(&broken.model_id);
    let _ = tokio::task::spawn_blocking(move || drop(broken)).await; // waits for its memory to be freed
    if let Some(def) = model {
        set_status(EngineStatus { error: error.map(Into::into), ..model_status(if error.is_some() { "error" } else { "loading" }, &def) });
    }
}

/// Stop `llama-server` processes left behind by earlier runs: those started from one of our
/// binaries whose parent has died (re-parented to launchd, PPID 1). The leash makes these
/// impossible now; this cleans up after builds that didn't have it. Engines with a live parent belong to another running instance (a second app
/// window, `cargo test`) and are left alone.
fn reap_orphaned_server() {
    let ours: Vec<String> = server_binary_candidates()
        .into_iter()
        .filter_map(|p| std::fs::canonicalize(&p).ok().or(Some(p)))
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    let Ok(out) = std::process::Command::new("ps").args(["-A", "-o", "pid=,ppid=,command="]).output() else {
        return;
    };
    for (pid, cmd) in orphaned_servers(&String::from_utf8_lossy(&out.stdout), &ours) {
        log::info!("[Sidecar] stopping orphaned llama-server (pid {}): {}", pid, cmd);
        let _ = std::process::Command::new("kill").arg(pid.to_string()).status();
    }
}

/// From `ps -o pid=,ppid=,command=` output: (pid, command) of orphans running one of `binaries`.
fn orphaned_servers(ps_output: &str, binaries: &[String]) -> Vec<(u32, String)> {
    ps_output
        .lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let pid: u32 = parts.next()?.parse().ok()?;
            let ppid: u32 = parts.next()?.parse().ok()?;
            let cmd = parts.collect::<Vec<_>>().join(" ");
            let exe = cmd.split_whitespace().next()?;
            (ppid == 1 && binaries.iter().any(|b| b == exe)).then_some((pid, cmd))
        })
        .collect()
}

const EXTERNAL_RUNNERS: [(&str, u16); 3] = [("Ollama", 11434), ("LM Studio", 1234), ("llama-server", DEFAULT_LLAMA_PORT)];

/// Ensure an inference engine is available.
///
/// Prefers our own `llama-server` running the user's selected model, so the model picker is
/// always honoured. Falls back to an already-running Ollama / LM Studio / llama-server only when
/// no model is installed or the binary is missing.
pub async fn ensure_engine() -> Result<EngineHandle, String> {
    let mut guard = SUPERVISOR.lock().await;
    let active = loop {
        if SHUTTING_DOWN.load(Ordering::SeqCst) {
            return Err("Alexandria is closing.".into());
        }
        let epoch = EPOCH.load(Ordering::SeqCst);
        let active = crate::models::resolve_active_model();
        let (Some(def), Some(binary)) = (active.clone(), resolve_server_binary()) else { break active };

        // The process being alive is enough: probing /health here would cost every question a
        // round trip, and a slow reply under memory pressure would look like a dead engine.
        if let Some(sup) = guard.as_ref() {
            if sup.model_id == def.id && sup.is_alive() {
                return Ok(EngineHandle { port: sup.port, model: Some(def), external_model: None, key: Some(sup.key.clone()), epoch });
            }
        }
        if guard.take().is_none() {
            static REAP: std::sync::Once = std::sync::Once::new();
            REAP.call_once(reap_orphaned_server);
        }
        set_status(model_status("loading", &def));
        let model_path = crate::models::models_dir().join(&def.filename);
        let started = LlamaServerSupervisor::start(&binary, &model_path, &def.id, def.context_window, epoch).await;
        if EPOCH.load(Ordering::SeqCst) != epoch {
            continue; // The user picked another model while this one was loading.
        }
        return match started {
            Ok(sup) => {
                let (port, key) = (sup.port, Some(sup.key.clone()));
                *guard = Some(sup);
                set_status(EngineStatus { runner: Some("Built-in".into()), port: Some(port), ..model_status("ready", &def) });
                Ok(EngineHandle { port, model: Some(def), external_model: None, key, epoch })
            }
            Err(e) => {
                let msg = format!("Couldn't start the model {}: {}", def.name, e);
                log::error!("[Sidecar] {}", msg);
                set_status(EngineStatus { error: Some(msg.clone()), ..model_status("error", &def) });
                Err(msg)
            }
        };
    };
    drop(guard);

    let epoch = EPOCH.load(Ordering::SeqCst);
    for (name, port) in EXTERNAL_RUNNERS {
        let client = crate::generation::LlamaClient::new(port);
        // Listing a model that runs here is the proof that it's a model server, not just something
        // on that port.
        if let Some(model_id) = client.first_model_id().await {
            let model_id = Some(model_id);
            set_status(EngineStatus {
                state: "external".into(),
                model_name: model_id.clone(),
                runner: Some(name.into()),
                port: Some(port),
                ..Default::default()
            });
            return Ok(EngineHandle { port, model: None, external_model: model_id, key: None, epoch });
        }
    }

    let msg = if active.is_none() {
        "No model installed yet. Open Models to download one."
    } else {
        "The built-in model engine is missing from this installation. Reinstall Alexandria to restore it."
    };
    set_status(EngineStatus { state: "no_model".into(), error: Some(msg.into()), ..Default::default() });
    Err(msg.into())
}

/// Replace the engine with the currently selected model, now. The old server is stopped even if
/// it's mid-load or mid-answer (answers in progress restart on the new model, see `stream_chat`),
/// the UI is told straight away, and the new model loads in the background.
pub fn switch_engine() {
    let epoch = EPOCH.fetch_add(1, Ordering::SeqCst) + 1;
    if let Some(def) = crate::models::resolve_active_model() {
        set_status(model_status("loading", &def));
    }
    tauri::async_runtime::spawn(async move {
        let _ = tokio::task::spawn_blocking(move || kill_live(epoch)).await;
        if let Err(e) = ensure_engine().await {
            log::warn!("[Sidecar] switch: {}", e);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_orphans_of_our_binary_are_reaped() {
        let ours = vec!["/app/bin/llama-server".to_string()];
        let ps = "  101     1 /app/bin/llama-server --port 1\n\
                    102  5000 /app/bin/llama-server --port 2\n\
                    103     1 /opt/homebrew/bin/llama-server --port 3\n\
                    104     1 /usr/sbin/cron\n";
        let reaped: Vec<u32> = orphaned_servers(ps, &ours).into_iter().map(|(p, _)| p).collect();
        // 102 has a live parent (another instance); 103 is someone else's llama-server.
        assert_eq!(reaped, vec![101]);
    }

    #[test]
    fn test_ephemeral_port_discovery() {
        let port1 = LlamaServerSupervisor::find_available_port();
        let port2 = LlamaServerSupervisor::find_available_port();
        assert!(port1 > 1024);
        assert!(port2 > 1024);
    }

    #[tokio::test]
    async fn test_health_check_timeout() {
        let unused_port = LlamaServerSupervisor::find_available_port();
        let res = LlamaServerSupervisor::wait_until_healthy(unused_port, Duration::from_millis(250), || true).await;
        assert!(res.is_err());
        // A server that died while loading is reported at once, not after the timeout.
        let t = Instant::now();
        let res = LlamaServerSupervisor::wait_until_healthy(unused_port, Duration::from_secs(60), || false).await;
        assert!(res.is_err() && t.elapsed() < Duration::from_secs(1));
    }

    fn pid_exists(pid: u32) -> bool {
        // SAFETY: signal 0 only checks for existence.
        unsafe { libc::kill(pid as i32, 0) == 0 }
    }
    fn wait_gone(pid: u32) -> bool {
        (0..100).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            !pid_exists(pid)
        })
    }
    /// A stand-in server: a script named llama-server that just stays alive.
    fn fake_server(dir: &Path) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let bin = dir.join("llama-server");
        std::fs::write(&bin, "#!/bin/sh\nwhile :; do sleep 0.2; done\n").unwrap();
        std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
        bin
    }

    /// The shutdown guarantee: when the pipe closes without us having killed the server (what the
    /// kernel does when the app is SIGKILLed or crashes), the watcher kills it.
    #[test]
    fn server_dies_when_the_leash_is_cut() {
        let dir = tempfile::tempdir().unwrap();
        let p = ServerProcess::spawn(&fake_server(dir.path()), &[], "", None, 0).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        assert!(p.is_alive());
        drop(lock(&p.inner).1.take());
        let died = (0..100).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            !p.is_alive()
        });
        assert!(died, "server survived losing its parent");
    }

    #[test]
    fn dropping_the_handle_stops_the_server() {
        let dir = tempfile::tempdir().unwrap();
        let p = ServerProcess::spawn(&fake_server(dir.path()), &[], "", None, 0).unwrap();
        let pid = p.pid();
        assert!(pid_exists(pid));
        drop(p);
        assert!(wait_gone(pid));
    }

    /// Needs an installed model and the llama-server binary: `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn test_ensure_engine_and_query() {
        let handle = ensure_engine().await.expect("engine should start");
        let client = handle.client();
        assert!(client.check_health().await);
        // A web page can reach the port; without the key it gets nothing.
        let http = reqwest::Client::new();
        for path in ["/v1/models", "/v1/chat/completions", "/props", "/slots"] {
            let url = format!("http://127.0.0.1:{}{}", handle.port, path);
            let res = http.post(&url).header("Origin", "https://evil.example").json(&serde_json::json!({ "messages": [] })).send().await.unwrap();
            assert!(!res.status().is_success(), "{} answered without the key", path);
            assert_ne!(res.headers().get("access-control-allow-origin").and_then(|v| v.to_str().ok()), Some("https://evil.example"));
        }
        let opts = crate::generation::GenerationOptions::for_mode(false, false, crate::models::ReasoningMode::Toggle, "Qwen");
        let msgs = vec![crate::generation::ChatTurnMessage { role: "user".into(), content: "Answer with one digit: what is 2+2?".into() }];
        let text = client.chat(&msgs, &opts).await.expect("chat failed");
        assert!(text.contains('4'), "got: {}", text);
        SUPERVISOR.lock().await.take();
    }

    struct Collect(std::sync::Mutex<Vec<crate::generation::StreamEvent>>);
    impl crate::generation::EventSink for Collect {
        fn emit(&self, ev: crate::generation::StreamEvent) {
            self.0.lock().unwrap().push(ev);
        }
    }

    /// Grounded prompt end-to-end against the installed model: streams tokens and cites [n].
    /// The token estimates must not run low on real text, or the answer's room isn't really there.
    #[tokio::test]
    #[ignore]
    async fn long_prompts_leave_room_for_the_answer() {
        use crate::generation::{prompt::{build_messages, Attachment, Limits}, GenerationOptions, StreamEvent};
        let handle = ensure_engine().await.expect("engine should start");
        // This project's own source and guide: code and prose, denser than most notes.
        let text = [include_str!("../../docs/development.md"), include_str!("lib.rs")].concat();
        let limits = Limits { window: 16384, reserve: 6144, shrink: 0 };
        let att = Attachment { title: "Long", content: &text };
        let (msgs, used) = build_messages("In one sentence, what is this?", None, Some(&att), &[], &limits, false);
        assert!(used.attachment_shortened);
        let mut opts = GenerationOptions::for_mode(false, false, crate::models::ReasoningMode::Toggle, "");
        opts.max_tokens = 60;
        let sink = Collect(std::sync::Mutex::new(Vec::new()));
        handle.client().stream_chat(&msgs, &opts, &sink).await.expect("stream failed");
        let events = sink.0.lock().unwrap();
        let counted = events.iter().find_map(|e| if let StreamEvent::Usage { prompt, .. } = e { Some(*prompt as usize) } else { None }).expect("no token counts");
        println!("estimated {}, counted {}", used.instructions + used.attachments + used.question, counted);
        assert!(counted + limits.reserve <= limits.window, "{counted} tokens");
    }

    #[tokio::test]
    #[ignore]
    async fn test_grounded_stream_cites_sources() {
        use crate::generation::{prompt::{build_messages, Limits, PromptSource}, GenerationOptions, StreamEvent};
        let handle = ensure_engine().await.expect("engine should start");
        let sources = [
            PromptSource { index: 1, title: "Constitution of the United States", section: "Ratification", text: "The Constitution became operative on June 21, 1788, when New Hampshire became the ninth state to ratify it.", own: false },
            PromptSource { index: 2, title: "Federalist Papers", section: "Overview", text: "The Federalist Papers are 85 essays written by Alexander Hamilton, James Madison, and John Jay under the pseudonym Publius.", own: false },
        ];
        let limits = Limits { window: handle.context_window() as usize, reserve: 2048, shrink: 0 };
        let (msgs, _) = build_messages("When did the Constitution take effect, and who wrote the Federalist Papers?", Some(&sources), None, &[], &limits, false);
        let reasoning = handle.model.as_ref().map(|m| m.reasoning).unwrap_or(crate::models::ReasoningMode::None);
        let opts = GenerationOptions::for_mode(true, false, reasoning, "");
        let sink = Collect(std::sync::Mutex::new(Vec::new()));
        let answer = handle.client().stream_chat(&msgs, &opts, &sink).await.expect("stream failed");
        let tokens = sink.0.lock().unwrap().iter().filter(|e| matches!(e, StreamEvent::Token(_))).count();
        println!("MODEL: {:?}\nTOKENS: {}\nANSWER:\n{}", handle.model.as_ref().map(|m| &m.name), tokens, answer);
        assert!(tokens > 5, "expected incremental streaming");
        assert!(answer.contains("[1]") && answer.contains("[2]"), "expected both citations");
        assert!(answer.contains("1788"));
        SUPERVISOR.lock().await.take();
    }
}
