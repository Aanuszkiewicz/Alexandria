---
id: hardware-profiling-and-memory-matrix
title: "Hardware Detection Mechanics & Runtime Operating Profile Matrix"
aliases: ["Hardware Profiling", "Operating Profiles", "Memory Matrix"]
tags: [hardware, memory, profiles, os, sysctl, dxgi, metal, cuda]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[apple-silicon-memory-budget]]"
  - "[[llama-server-supervisor]]"
  - "[[tri-pane-notebooklm-ui]]"
affected_components:
  - "src-tauri/src/profiler/mod.rs"
  - "src-tauri/src/lib.rs"
  - "src/components/profile/ProfileModal.tsx"
summary: >-
  OS-level hardware probing mechanics across macOS, Windows, and Linux, paired
  with the three-tier operating profile matrix dictating model weights and context sizes.
---

# Hardware Detection & Operating Profile Matrix

Upon startup and on-demand via the **Profile** modal in the top right, the native Rust core probes host hardware capabilities before initializing models, allocating memory buffers, or spawning the `llama-server` sidecar.

## Interactive Profile & Model Selection UI
The UI is accessible by clicking the **Profile** pill or avatar button in the top right header:
1. **Hardware Discovery Tab:** Shows real-time host CPU chip name, core count, total & available unified RAM, and a partitioned visual budget bar verifying the $\le 11.0\text{ GB}$ ceiling limit per [[apple-silicon-memory-budget]].
2. **Model Selection Tab:** Presents the 3 Operating Profile Tiers (Tier 1 Lean, Tier 2 Standard, Tier 3 Max Reasoning), displaying local GGUF weights status, context window selection (2k, 4k, 8k tokens), and sampling temperature controls.
3. **Inference Runners Tab:** Probes loopback ports (8080 for `llama-server`, 11434 for `Ollama`, 1234 for `LM Studio`) with live latency and online status checks.

## OS-Specific Detection Mechanics

### macOS (Apple Silicon / Darwin)
- Queries `libc::sysctlbyname` with keys:
  - `hw.memsize`: Total physical unified RAM.
  - `hw.ncpu`: CPU core count (performance + efficiency).
- Tests Apple Metal device availability, device name, and head-room via `metal-rs`.
- Probes dynamic memory pressure via `mach::vm_types` and `task_info`.

### Windows 11 (x86_64)
- Queries DXGI adapter descriptions via `windows::Win32::Graphics::Dxgi` to detect discrete GPU presence, dedicated video memory (VRAM), and shared memory.
- Fallback queries `GlobalMemoryStatusEx` for total physical and available system RAM.

### Linux (x86_64)
- Reads `/proc/meminfo` (specifically `MemTotal` and `MemAvailable`).
- Programmatically executes or links against `rocm-smi` (AMD ROCm) or `nvidia-smi` (NVIDIA NVML) APIs.
- Probes Vulkan driver physical devices and memory heaps via `ash`.

---

## Operating Profile Matrix

The tier and recommended model are derived from **total** RAM (`profiler::determine_tier_allocation`). Available RAM fluctuates with other apps, which made the old tier flip between runs.

| Profile Tier | Total RAM | Recommended model | File | Context |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Lean)** | < 12 GB | Qwen3.5 4B | Q4_K_M, 2.7 GB | 16k |
| **Tier 2 (Standard, 16 GB baseline)** | 12–32 GB | Qwen3.5 9B | Q4_K_M, 5.7 GB | 32k |
| **Tier 3 (Max)** | ≥ 32 GB | Qwen3.8 27B | UD-Q4_K_M, 16.6 GB | 32k |

The recommendation is only a default. Users pick any model in the Models dialog; see [[model-catalog]] for the full list, RAM requirements and thinking support. All layers are offloaded to the GPU (`--n-gpu-layers 999`); llama.cpp clamps to the model's layer count.

## Context window

Each catalog entry carries its own `context_window`, passed to `llama-server --ctx-size`. Qwen3.5 and Gemma 4 use hybrid/sliding-window attention, so 32k contexts stay within the [[apple-silicon-memory-budget]] on 16 GB machines.
