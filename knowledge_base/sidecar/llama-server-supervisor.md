---
id: llama-server-supervisor
title: "LLM Sidecar Supervisor & Process Watchdog"
aliases: ["Sidecar Supervisor", "llama-server", "Process Supervisor"]
tags: [sidecar, llama-cpp, supervisor, rust, tauri]
created: 2026-11-06
updated: 2026-11-08
status: stable
prerequisites:
  - "[[system-overview]]"
  - "[[hardware-profiling-and-memory-matrix]]"
related_docs:
  - "[[grounded-prompt-specification]]"
  - "[[cross-platform-matrix]]"
affected_components:
  - "src-tauri/src/sidecar.rs"
  - "src-tauri/src/generation/mod.rs"
summary: >-
  Implementation contract and lifecycle specification for LlamaServerSupervisor,
  managing the llama-server child process, port assignment, health checking, multi-runner auto-discovery, and crash recovery.
---

# LLM Sidecar Supervisor & Process Watchdog

The application isolates large-language model neural inference into an external process (`llama-server` compiled from `llama.cpp` with Apple Silicon Metal acceleration). This sandboxes native C/C++ SIMD/Metal execution away from the Tauri desktop shell.

## Supervised Architecture & Auto-Discovery

1. **Auto-Discovery Multi-Runner Strategy:**
   Before launching a child process, the supervisor probes standard loopback ports for an existing active neural inference runner:
   - Port `8080`: `llama-server` native instance
   - Port `11434`: `Ollama` local service
   - Port `1234`: `LM Studio` local service
   If any local runner is healthy, requests are automatically routed via standard `/v1/chat/completions`.

2. **Automated Metal Sidecar Launch:**
   If no existing runner is active, the supervisor locates:
   - Binary: `data/bin/llama-server` (or Tauri externalBin `src-tauri/binaries/llama-server-aarch64-apple-darwin`)
   - Weights: `data/models/Qwen2.5-7B-Instruct-Q4_K_M.gguf` (~4.68 GB, Q4_K_M quantization)
   And automatically spawns the process on `127.0.0.1:8080` with `-ngl 99` (all layers offloaded to Apple Silicon Metal) and context size `4096`.

3. **Safe Teardown & Lifecycle:**
   Processes are spawned with `kill_on_drop(true)` and an explicit `shutdown()` method to guarantee no orphan background processes when the user exits the application.

## Rust Supervisor Implementation Contract

```rust
// Supervision lifecycle in src-tauri/src/sidecar.rs
use std::path::Path;
use std::time::Duration;
use tauri_plugin_shell::ShellExt;

pub struct LlamaServerSupervisor {
    child_process: Option<tauri_plugin_shell::process::CommandChild>,
    port: u16,
}

impl LlamaServerSupervisor {
    pub async fn spawn(
        app: &tauri::AppHandle, 
        model_path: &Path, 
        port: u16, 
        gpu_layers: u32,
        ctx_size: u32
    ) -> Result<Self, String> {
        let (mut rx, child) = app.shell()
            .sidecar("llama-server")
            .map_err(|e| e.to_string())?
            .args([
                "--model", model_path.to_str().ok_or("Invalid model path")?,
                "--port", &port.to_string(),
                "--n-gpu-layers", &gpu_layers.to_string(),
                "--ctx-size", &ctx_size.to_string(),
                "--parallel", "1",
                "--embeddings", "false"
            ])
            .spawn()
            .map_err(|e| e.to_string())?;

        // Await health endpoint ready: http://127.0.0.1:{port}/health
        Self::poll_health_check(port, Duration::from_secs(30)).await?;
        
        Ok(Self { 
            child_process: Some(child), 
            port 
        })
    }

    pub async fn poll_health_check(port: u16, timeout: Duration) -> Result<(), String> {
        let start = std::time::Instant::now();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(500))
            .build()
            .map_err(|e| e.to_string())?;
        let url = format!("http://127.0.0.1:{}/health", port);

        while start.elapsed() < timeout {
            if let Ok(res) = client.get(&url).send().await {
                if res.status().is_success() {
                    return Ok(());
                }
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }

        Err(format!("llama-server failed to respond healthy within {:?}", timeout))
    }

    pub fn shutdown(&mut self) {
        if let Some(child) = self.child_process.take() {
            let _ = child.kill();
        }
    }
}
```

## Lifecycle & Supervision Rules

1. **Port Selection:** Dynamically finds an open loopback port (defaulting to `8080` or random unprivileged loopback `127.0.0.1:0`) to avoid conflicts.
2. **Health Check Gate:** Tauri IPC commands for text generation remain blocked with informative loading states until `http://127.0.0.1:{port}/health` returns HTTP 200 OK.
3. **Crash Recovery Watchdog:** The supervisor listens to stdout/stderr event receivers. If the child process terminates unexpectedly:
   - Captures last stderr traces.
   - Restarts child process up to 3 times with exponential backoff.
   - Emits a typed Tauri event `llama-server://crashed` to the UI.
4. **Clean Exit:** Implements Rust `Drop` trait and hooks into Tauri's window close/application exit lifecycle to ensure no orphan `llama-server` background processes remain.
