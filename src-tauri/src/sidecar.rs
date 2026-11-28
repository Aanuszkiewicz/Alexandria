use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

pub const DEFAULT_LLAMA_PORT: u16 = 8080;
pub const MAX_AUTO_RESTARTS: u32 = 3;

pub enum SupervisorChild {
    Sidecar(CommandChild),
    Process(tokio::process::Child),
}

impl SupervisorChild {
    pub fn kill(self) {
        match self {
            SupervisorChild::Sidecar(c) => {
                let _ = c.kill();
            }
            SupervisorChild::Process(mut p) => {
                let _ = p.start_kill();
            }
        }
    }
}

/// Global supervisor singleton for automated sidecar process management.
pub static SUPERVISOR: tokio::sync::Mutex<Option<LlamaServerSupervisor>> = tokio::sync::Mutex::const_new(None);

/// Supervisor for the `llama-server` sidecar process.
/// Manages ephemeral port allocation, health polling, crash watchdog, and clean teardown.
/// Conforms to [[llama-server-supervisor]].
pub struct LlamaServerSupervisor {
    child_process: Option<SupervisorChild>,
    pub port: u16,
    /// Catalog id of the loaded model.
    pub model_id: String,
    #[allow(dead_code)]
    pub model_path: PathBuf,
    #[allow(dead_code)]
    pub gpu_layers: u32,
    #[allow(dead_code)]
    pub ctx_size: u32,
    crash_count: Arc<AtomicU32>,
    is_shutting_down: Arc<AtomicBool>,
}

impl LlamaServerSupervisor {
    /// Dynamically discover an unused loopback TCP port to avoid host port collisions.
    pub fn find_available_port() -> u16 {
        TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .map(|addr| addr.port())
            .unwrap_or(DEFAULT_LLAMA_PORT)
    }

    /// Spawn the `llama-server` native child process directly with library path isolation and health check gate.
    pub async fn spawn_process(
        binary_path: &Path,
        model_path: &Path,
        port: Option<u16>,
        gpu_layers: u32,
        ctx_size: u32,
    ) -> Result<Self, String> {
        let assigned_port = port.unwrap_or_else(Self::find_available_port);
        let crash_count = Arc::new(AtomicU32::new(0));
        let is_shutting_down = Arc::new(AtomicBool::new(false));

        let binary_canonical = std::fs::canonicalize(binary_path)
            .unwrap_or_else(|_| binary_path.to_path_buf());
        let model_canonical = std::fs::canonicalize(model_path)
            .unwrap_or_else(|_| model_path.to_path_buf());

        let model_str = model_canonical
            .to_str()
            .ok_or_else(|| "Invalid model path UTF-8 sequence".to_string())?;

        let binary_dir = binary_canonical
            .parent()
            .ok_or_else(|| "Invalid binary parent directory".to_string())?;

        let mut cmd = tokio::process::Command::new(&binary_canonical);
        cmd.current_dir(binary_dir);
        cmd.env("DYLD_LIBRARY_PATH", binary_dir);
        cmd.args([
            "--host",
            "127.0.0.1",
            "--model",
            model_str,
            "--port",
            &assigned_port.to_string(),
            "--n-gpu-layers",
            &gpu_layers.to_string(),
            "--ctx-size",
            &ctx_size.to_string(),
            "--parallel",
            "1",
            "--jinja",
            // Put chain-of-thought in `reasoning_content` instead of inline <think> tags.
            "--reasoning-format",
            "deepseek",
        ]);
        cmd.kill_on_drop(true);
        // Keep the last run's output for diagnosing load failures.
        let log_path = crate::storage::resolve_data_dir().join("llama-server.log");
        match std::fs::File::create(&log_path).and_then(|f| f.try_clone().map(|g| (f, g))) {
            Ok((out, err)) => {
                cmd.stdout(out);
                cmd.stderr(err);
            }
            Err(_) => {
                cmd.stdout(std::process::Stdio::null());
                cmd.stderr(std::process::Stdio::null());
            }
        }

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed spawning llama-server process at {:?}: {}", binary_canonical, e))?;

        // Block until health endpoint returns HTTP 200 OK. Large models (17–22 GB) can take a
        // couple of minutes to map from a cold disk.
        let mut child = child;
        if let Err(e) = Self::poll_health_check(assigned_port, Duration::from_secs(180)).await {
            let _ = child.start_kill();
            return Err(e);
        }

        Ok(Self {
            child_process: Some(SupervisorChild::Process(child)),
            port: assigned_port,
            model_id: String::new(),
            model_path: model_canonical,
            gpu_layers,
            ctx_size,
            crash_count,
            is_shutting_down,
        })
    }

    /// Spawn the `llama-server` child process via Tauri shell sidecar or native binary fallback.
    pub async fn spawn(
        app: &tauri::AppHandle,
        model_path: &Path,
        port: Option<u16>,
        gpu_layers: u32,
        ctx_size: u32,
    ) -> Result<Self, String> {
        if let Some(bin) = resolve_server_binary() {
            return Self::spawn_process(&bin, model_path, port, gpu_layers, ctx_size).await;
        }

        let assigned_port = port.unwrap_or_else(Self::find_available_port);
        let crash_count = Arc::new(AtomicU32::new(0));
        let is_shutting_down = Arc::new(AtomicBool::new(false));

        let model_str = model_path
            .to_str()
            .ok_or_else(|| "Invalid model path UTF-8 sequence".to_string())?;

        let (mut rx, child) = app
            .shell()
            .sidecar("llama-server")
            .map_err(|e| format!("Failed locating llama-server sidecar binary: {}", e))?
            .args([
                "--host",
                "127.0.0.1",
                "--model",
                model_str,
                "--port",
                &assigned_port.to_string(),
                "--n-gpu-layers",
                &gpu_layers.to_string(),
                "--ctx-size",
                &ctx_size.to_string(),
                "--parallel",
                "1",
            ])
            .spawn()
            .map_err(|e| format!("Failed spawning llama-server process: {}", e))?;

        // Background crash watchdog loop
        let watchdog_crashes = Arc::clone(&crash_count);
        let watchdog_shutdown = Arc::clone(&is_shutting_down);

        tokio::spawn(async move {
            use tauri_plugin_shell::process::CommandEvent;
            while let Some(event) = rx.recv().await {
                match event {
                    CommandEvent::Terminated(payload) => {
                        if !watchdog_shutdown.load(Ordering::SeqCst) {
                            let count = watchdog_crashes.fetch_add(1, Ordering::SeqCst) + 1;
                            log::error!(
                                "llama-server terminated unexpectedly (code: {:?}, signal: {:?}). Crash count: {}/{}",
                                payload.code, payload.signal, count, MAX_AUTO_RESTARTS
                            );
                        }
                        break;
                    }
                    CommandEvent::Error(err) => {
                        log::warn!("llama-server stderr: {}", err);
                    }
                    _ => {}
                }
            }
        });

        // Block until health endpoint returns HTTP 200 OK
        Self::poll_health_check(assigned_port, Duration::from_secs(45)).await?;

        Ok(Self {
            child_process: Some(SupervisorChild::Sidecar(child)),
            port: assigned_port,
            model_id: String::new(),
            model_path: model_path.to_path_buf(),
            gpu_layers,
            ctx_size,
            crash_count,
            is_shutting_down,
        })
    }

    /// Health endpoint gate: polls http://127.0.0.1:{port}/health with exponential backoff.
    pub async fn poll_health_check(port: u16, timeout: Duration) -> Result<(), String> {
        let start = std::time::Instant::now();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(600))
            .no_proxy()
            .build()
            .map_err(|e| format!("Failed building HTTP client: {}", e))?;
        let url = format!("http://127.0.0.1:{}/health", port);

        let mut backoff_ms = 100u64;

        while start.elapsed() < timeout {
            if let Ok(res) = client.get(&url).send().await {
                if res.status().is_success() {
                    return Ok(());
                }
            }
            tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
            backoff_ms = (backoff_ms * 3 / 2).min(1000);
        }

        Err(format!(
            "llama-server failed to respond healthy on port {} within {:?}",
            port, timeout
        ))
    }

    pub fn pid(&self) -> Option<u32> {
        match self.child_process.as_ref()? {
            SupervisorChild::Process(p) => p.id(),
            SupervisorChild::Sidecar(c) => Some(c.pid()),
        }
    }

    /// Returns the loopback port assigned to the sidecar.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Number of unexpected terminations observed.
    pub fn crash_count(&self) -> u32 {
        self.crash_count.load(Ordering::SeqCst)
    }

    /// Graceful shutdown terminating child process.
    pub fn shutdown(&mut self) {
        self.is_shutting_down.store(true, Ordering::SeqCst);
        if let Some(child) = self.child_process.take() {
            child.kill();
            let _ = std::fs::remove_file(pid_file());
        }
    }
}

impl Drop for LlamaServerSupervisor {
    fn drop(&mut self) {
        self.shutdown();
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

fn set_status(st: EngineStatus) {
    if let Ok(mut g) = STATUS.write() {
        *g = Some(st);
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
}

impl EngineHandle {
    pub fn client(&self) -> crate::generation::LlamaClient {
        crate::generation::LlamaClient::new(self.port).with_model(self.external_model.clone())
    }
    pub fn context_window(&self) -> u32 {
        self.model.as_ref().map(|m| m.context_window).unwrap_or(8192)
    }
}

fn pid_file() -> PathBuf {
    crate::storage::resolve_data_dir().join("llama-server.pid")
}

/// Kill a llama-server we started in a previous run that wasn't shut down (crash, force-quit,
/// or `tauri dev` restarting the app). Only kills the PID if it is still a llama-server.
/// Stop `llama-server` processes left behind by earlier runs: those started from one of our
/// binaries whose parent has died (re-parented to launchd, PPID 1). Force-quits, crashes and
/// `tauri dev` restarts skip the exit hook, so without this every one leaks an engine holding
/// several GB. Engines with a live parent belong to another running instance (a second app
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
    let _ = std::fs::remove_file(pid_file());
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
    let active = crate::models::resolve_active_model();
    let mut guard = SUPERVISOR.lock().await;

    if let (Some(def), Some(sup)) = (active.as_ref(), guard.as_ref()) {
        if sup.model_id == def.id && crate::generation::LlamaClient::new(sup.port).check_health().await {
            return Ok(EngineHandle { port: sup.port, model: Some(def.clone()), external_model: None });
        }
    }

    if let (Some(def), Some(binary)) = (active.clone(), resolve_server_binary()) {
        if let Some(mut old) = guard.take() {
            old.shutdown();
        } else {
            reap_orphaned_server();
        }
        set_status(EngineStatus {
            state: "loading".into(),
            model_id: Some(def.id.clone()),
            model_name: Some(def.name.clone()),
            context_window: Some(def.context_window),
            reasoning: Some(def.reasoning),
            ..Default::default()
        });
        let model_path = crate::models::models_dir().join(&def.filename);
        let port = LlamaServerSupervisor::find_available_port();
        match LlamaServerSupervisor::spawn_process(&binary, &model_path, Some(port), 999, def.context_window).await {
            Ok(mut sup) => {
                sup.model_id = def.id.clone();
                if let Some(pid) = sup.pid() {
                    let _ = std::fs::write(pid_file(), pid.to_string());
                }
                let port = sup.port;
                *guard = Some(sup);
                set_status(EngineStatus {
                    state: "ready".into(),
                    model_id: Some(def.id.clone()),
                    model_name: Some(def.name.clone()),
                    runner: Some("Built-in".into()),
                    port: Some(port),
                    context_window: Some(def.context_window),
                    reasoning: Some(def.reasoning),
                    error: None,
                });
                return Ok(EngineHandle { port, model: Some(def), external_model: None });
            }
            Err(e) => {
                log::error!("[Sidecar] failed to start {}: {}", def.name, e);
                set_status(EngineStatus {
                    state: "error".into(),
                    model_id: Some(def.id.clone()),
                    model_name: Some(def.name.clone()),
                    error: Some(e.clone()),
                    ..Default::default()
                });
                return Err(format!("Couldn't start {}: {}", def.name, e));
            }
        }
    }
    drop(guard);

    for (name, port) in EXTERNAL_RUNNERS {
        let client = crate::generation::LlamaClient::new(port);
        if client.check_health().await {
            let model_id = client.first_model_id().await;
            set_status(EngineStatus {
                state: "external".into(),
                model_name: model_id.clone(),
                runner: Some(name.into()),
                port: Some(port),
                ..Default::default()
            });
            return Ok(EngineHandle { port, model: None, external_model: model_id });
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

/// Stop the current engine and start the active model in the background.
pub async fn restart_engine() {
    if let Some(mut sup) = SUPERVISOR.lock().await.take() {
        sup.shutdown();
    }
    if let Err(e) = ensure_engine().await {
        log::warn!("[Sidecar] restart: {}", e);
    }
}

/// Kill the managed llama-server (called on app exit; statics are never dropped).
pub async fn shutdown_engine() {
    if let Some(mut sup) = SUPERVISOR.lock().await.take() {
        sup.shutdown();
    }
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
        let res = LlamaServerSupervisor::poll_health_check(unused_port, Duration::from_millis(250)).await;
        assert!(res.is_err());
    }

    /// Needs an installed model and the llama-server binary: `cargo test -- --ignored`.
    #[tokio::test]
    #[ignore]
    async fn test_ensure_engine_and_query() {
        let handle = ensure_engine().await.expect("engine should start");
        let client = handle.client();
        assert!(client.check_health().await);
        let opts = crate::generation::GenerationOptions::for_mode(false, false, crate::models::ReasoningMode::Toggle, "Qwen");
        let msgs = vec![crate::generation::ChatTurnMessage { role: "user".into(), content: "Answer with one digit: what is 2+2?".into() }];
        let text = client.chat(&msgs, &opts).await.expect("chat failed");
        assert!(text.contains('4'), "got: {}", text);
        shutdown_engine().await;
    }

    struct Collect(std::sync::Mutex<Vec<crate::generation::StreamEvent>>);
    impl crate::generation::EventSink for Collect {
        fn emit(&self, ev: crate::generation::StreamEvent) {
            self.0.lock().unwrap().push(ev);
        }
    }

    /// Grounded prompt end-to-end against the installed model: streams tokens and cites [n].
    #[tokio::test]
    #[ignore]
    async fn test_grounded_stream_cites_sources() {
        use crate::generation::{prompt::{build_messages, PromptSource}, GenerationOptions, StreamEvent};
        let handle = ensure_engine().await.expect("engine should start");
        let sources = [
            PromptSource { index: 1, title: "Constitution of the United States", section: "Ratification", text: "The Constitution became operative on June 21, 1788, when New Hampshire became the ninth state to ratify it." },
            PromptSource { index: 2, title: "Federalist Papers", section: "Overview", text: "The Federalist Papers are 85 essays written by Alexander Hamilton, James Madison, and John Jay under the pseudonym Publius." },
        ];
        let msgs = build_messages("When did the Constitution take effect, and who wrote the Federalist Papers?", Some(&sources), None, &[], 4000);
        let reasoning = handle.model.as_ref().map(|m| m.reasoning).unwrap_or(crate::models::ReasoningMode::None);
        let opts = GenerationOptions::for_mode(true, false, reasoning, "");
        let sink = Collect(std::sync::Mutex::new(Vec::new()));
        let id = crate::generation::begin_generation();
        let answer = handle.client().stream_chat(&msgs, &opts, id, &sink).await.expect("stream failed");
        let tokens = sink.0.lock().unwrap().iter().filter(|e| matches!(e, StreamEvent::Token(_))).count();
        println!("MODEL: {:?}\nTOKENS: {}\nANSWER:\n{}", handle.model.as_ref().map(|m| &m.name), tokens, answer);
        assert!(tokens > 5, "expected incremental streaming");
        assert!(answer.contains("[1]") && answer.contains("[2]"), "expected both citations");
        assert!(answer.contains("1788"));
        shutdown_engine().await;
    }
}
