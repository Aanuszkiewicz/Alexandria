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
        ]);
        cmd.kill_on_drop(true);

        let child = cmd
            .spawn()
            .map_err(|e| format!("Failed spawning llama-server process at {:?}: {}", binary_canonical, e))?;

        // Block until health endpoint returns HTTP 200 OK
        Self::poll_health_check(assigned_port, Duration::from_secs(45)).await?;

        Ok(Self {
            child_process: Some(SupervisorChild::Process(child)),
            port: assigned_port,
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
        }
    }
}

impl Drop for LlamaServerSupervisor {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Locate the precompiled `llama-server` binary on disk.
pub fn resolve_server_binary() -> Option<PathBuf> {
    let data_dir = crate::storage::resolve_data_dir();
    let data_bin = data_dir.join("bin").join("llama-server");
    if let Ok(canon) = std::fs::canonicalize(&data_bin) {
        return Some(canon);
    }
    if data_bin.exists() {
        return Some(data_bin);
    }
    let project_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
    let dev_bin = project_root.join("data").join("bin").join("llama-server");
    if let Ok(canon) = std::fs::canonicalize(&dev_bin) {
        return Some(canon);
    }
    if dev_bin.exists() {
        return Some(dev_bin);
    }
    None
}

/// Locate the downloaded GGUF neural model weights on disk.
pub fn resolve_model_path() -> Option<PathBuf> {
    let data_dir = crate::storage::resolve_data_dir();
    let data_model = data_dir.join("models").join("Qwen2.5-7B-Instruct-Q4_K_M.gguf");
    if let Ok(canon) = std::fs::canonicalize(&data_model) {
        return Some(canon);
    }
    if data_model.exists() {
        return Some(data_model);
    }
    let project_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf();
    let dev_model = project_root.join("data").join("models").join("Qwen2.5-7B-Instruct-Q4_K_M.gguf");
    if let Ok(canon) = std::fs::canonicalize(&dev_model) {
        return Some(canon);
    }
    if dev_model.exists() {
        return Some(dev_model);
    }
    None
}

/// Ensure that a local inference runner is actively running.
/// If an existing server (llama-server: 8080, Ollama: 11434, LM Studio: 1234) is responsive, returns its port.
/// Otherwise, spawns the native Metal `llama-server` binary with Qwen2.5-7B.
pub async fn ensure_llama_server_running() -> Result<u16, String> {
    // 1. Probe if any local inference server is already healthy
    for port in [DEFAULT_LLAMA_PORT, 11434, 1234] {
        let client = crate::generation::LlamaClient::new(port);
        if client.check_health().await {
            return Ok(port);
        }
    }

    // 2. Lock supervisor singleton and inspect state
    let mut guard = SUPERVISOR.lock().await;
    if let Some(ref sup) = *guard {
        let client = crate::generation::LlamaClient::new(sup.port);
        if client.check_health().await {
            return Ok(sup.port);
        }
    }

    // 3. Resolve local binary and GGUF weights
    let binary = resolve_server_binary()
        .ok_or_else(|| "llama-server binary not found on local system (checked data/bin/llama-server)".to_string())?;
    let model = resolve_model_path()
        .ok_or_else(|| "GGUF model not found on local system (checked data/models/Qwen2.5-7B-Instruct-Q4_K_M.gguf)".to_string())?;

    let port = if std::net::TcpListener::bind(format!("127.0.0.1:{}", DEFAULT_LLAMA_PORT)).is_ok() {
        DEFAULT_LLAMA_PORT
    } else {
        LlamaServerSupervisor::find_available_port()
    };
    let sup = LlamaServerSupervisor::spawn_process(&binary, &model, Some(port), 99, 4096).await?;
    let assigned_port = sup.port;
    *guard = Some(sup);
    Ok(assigned_port)
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[tokio::test]
    async fn test_ensure_llama_server_and_query() {
        let port_res = ensure_llama_server_running().await;
        assert!(port_res.is_ok(), "Failed ensuring llama-server: {:?}", port_res.err());
        let port = port_res.unwrap();
        let client = crate::generation::LlamaClient::new(port);
        assert!(client.check_health().await);
        let answer = client.complete_chat("You are a helpful assistant.", "Answer in one word: what is 2+2?", 64, 0.1).await;
        assert!(answer.is_ok(), "Chat failed: {:?}", answer.err());
        let text = answer.unwrap();
        assert!(text.contains("4"));
    }
}
