---
id: llama-server-supervisor
title: "LLM Sidecar Supervisor & Process Watchdog"
aliases: ["Sidecar Supervisor", "llama-server", "Process Supervisor"]
tags: [sidecar, llama-cpp, supervisor, rust, tauri]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[system-overview]]"
  - "[[hardware-profiling-and-memory-matrix]]"
related_docs:
  - "[[grounded-prompt-specification]]"
  - "[[cross-platform-matrix]]"
  - "[[model-catalog]]"
  - "[[llm-streaming-and-ipc-protocol]]"
affected_components:
  - "src-tauri/src/sidecar.rs"
  - "src-tauri/src/generation/mod.rs"
summary: >-
  Implementation contract and lifecycle specification for LlamaServerSupervisor,
  managing the llama-server child process, port assignment, health checking, multi-runner auto-discovery, and crash recovery.
---

# LLM Sidecar Supervisor & Process Watchdog

The application isolates large-language model neural inference into an external process (`llama-server` compiled from `llama.cpp` with Apple Silicon Metal acceleration). This sandboxes native C/C++ SIMD/Metal execution away from the Tauri desktop shell.

## Engine lifecycle (`sidecar::ensure_engine`)

`ensure_engine()` is called at startup (background) and before every chat request. It returns an `EngineHandle { port, model, external_model }` and keeps a global `EngineStatus` the UI polls via `get_engine_status`.

1. Resolve the active model (`models::resolve_active_model`, see [[model-catalog]]).
2. If our supervised server is already running **that** model and `/health` is OK, reuse it.
3. Otherwise, if a model and the `llama-server` binary exist: stop the old child, reap any orphan from a previous run, set status `loading`, spawn on a free loopback port, wait up to 180 s for `/health`, set status `ready`.
4. Only if no model is installed (or the binary is missing): fall back to an already-running **Ollama (11434)**, **LM Studio (1234)** or llama-server on 8080 (status `external`; the runner's first `/v1/models` id is sent as `model`).
5. Otherwise status `no_model` with a user-facing message.

The previous version probed external ports *first* and always loaded `Qwen2.5-7B-Instruct-Q4_K_M.gguf` with a 4k context, so the model picker had no effect.

### Spawn arguments

```
llama-server --host 127.0.0.1 --model <file> --port <free> --n-gpu-layers 999
             --ctx-size <model.context_window> --parallel 1 --jinja --reasoning-format deepseek
```

`--reasoning-format deepseek` puts chain-of-thought into `delta.reasoning_content`, which the UI shows as a collapsible "Reasoning" block ([[llm-streaming-and-ipc-protocol]]). stdout/stderr of the last run go to `data/llama-server.log`.

### Binary lookup

`data/bin/llama-server` first (it ships with its dylibs), then the repo's `data/bin`, then the copy next to the app executable. The Tauri `externalBin` copy in `target/debug/` lacks `libllama-server-impl.dylib` and fails to start.

## Switching models

`switch_active_model(id)` validates the file exists, persists the id (`settings.active_model_id`), and runs `restart_engine()` in the background. The UI shows "Loading <model>…" in the header until status becomes `ready`. After the first model download completes, the app activates it automatically.

## Clean exit & orphans

- `RunEvent::Exit` calls `shutdown_engine()`. Statics are never dropped in Rust, so the previous `Drop`-based cleanup never ran and left llama-server processes behind after every quit.
- The child's PID is written to `data/llama-server.pid`. On the next spawn, if that PID is still a `llama-server`, it is killed first. This covers crashes, force-quits and `tauri dev` restarts, which bypass the exit hook.

## Verification

- `sidecar::tests::test_ensure_engine_and_query` (ignored by default): spawns the installed model, asks "2+2", checks for "4", shuts down.
- `sidecar::tests::test_grounded_stream_cites_sources` (ignored): streams a grounded answer and checks both citations ([[grounded-prompt-specification]]).

Run with `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored` on a machine with a model installed.
