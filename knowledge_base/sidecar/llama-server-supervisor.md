---
id: llama-server-supervisor
title: "LLM Sidecar Supervisor & Process Watchdog"
aliases: ["Sidecar Supervisor", "llama-server", "Process Supervisor"]
tags: [sidecar, llama-cpp, supervisor, rust, tauri]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[system-overview]]"
  - "[[hardware-profiling-and-memory-matrix]]"
related_docs:
  - "[[grounded-prompt-specification]]"
  - "[[cross-platform-matrix]]"
affected_components:
  - "src-tauri/src/sidecar.rs"
summary: >-
  Implementation contract and lifecycle specification for LlamaServerSupervisor,
  managing the llama-server child process, port assignment, health checking, and crash recovery.
---

# LLM Sidecar Supervisor & Process Watchdog

The application isolates the large-language model inference engine into an external child process (`llama-server` compiled from `llama.cpp`). This sandboxes native C/C++ SIMD/Metal/Vulkan execution away from the Tauri desktop shell.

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
