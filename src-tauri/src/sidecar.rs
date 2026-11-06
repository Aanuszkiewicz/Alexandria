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
        ctx_size: u32,
    ) -> Result<Self, String> {
        let (_rx, child) = app
            .shell()
            .sidecar("llama-server")
            .map_err(|e| e.to_string())?
            .args([
                "--model",
                model_path.to_str().ok_or("Invalid model path")?,
                "--port",
                &port.to_string(),
                "--n-gpu-layers",
                &gpu_layers.to_string(),
                "--ctx-size",
                &ctx_size.to_string(),
                "--parallel",
                "1",
                "--embeddings",
                "false",
            ])
            .spawn()
            .map_err(|e| e.to_string())?;

        // Await health endpoint ready: http://127.0.0.1:{port}/health
        Self::poll_health_check(port, Duration::from_secs(30)).await?;

        Ok(Self {
            child_process: Some(child),
            port,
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

        Err(format!(
            "llama-server failed to respond healthy within {:?}",
            timeout
        ))
    }

    pub fn shutdown(&mut self) {
        if let Some(child) = self.child_process.take() {
            let _ = child.kill();
        }
    }
}
