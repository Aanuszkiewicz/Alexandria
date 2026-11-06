---
id: hardware-profiling-and-memory-matrix
title: "Hardware Detection Mechanics & Runtime Operating Profile Matrix"
aliases: ["Hardware Profiling", "Operating Profiles", "Memory Matrix"]
tags: [hardware, memory, profiles, os, sysctl, dxgi, metal, cuda]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[apple-silicon-memory-budget]]"
  - "[[llama-server-supervisor]]"
affected_components:
  - "src-tauri/src/profiler/mod.rs"
summary: >-
  OS-level hardware probing mechanics across macOS, Windows, and Linux, paired
  with the three-tier operating profile matrix dictating model weights and context sizes.
---

# Hardware Detection & Operating Profile Matrix

Upon startup, the native Rust core probes host hardware capabilities before initializing models, allocating memory buffers, or spawning the `llama-server` sidecar.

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

| Profile Tier | Hardware Trigger | Primary Generator Model | Quantization | Context Window ($C$) | Reranker Engine |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Tier 1 (Lean)** | Available RAM $< 10.0\text{ GB}$ | **Llama-3.2-3B-Instruct** | Q4_K_M (~2.2 GB) | 4,096 tokens | FlashRank CPU |
| **Tier 2 (Standard - M5 16GB Baseline)** | Available RAM $10.0\text{ to } 18.0\text{ GB}$ | **Qwen2.5-7B-Instruct** | Q4_K_M (~4.7 GB) | 8,192 tokens | FlashRank CPU |
| **Tier 3 (Max Reasoning)** | Available RAM $> 18.0\text{ GB}$ (or 16GB VRAM discrete GPU) | **Qwen2.5-14B-Instruct** | Q4_K_M (~8.5 GB) | 8,192 tokens | FlashRank CPU |

## Dynamic Fallback Behavior

If the host experiences external memory pressure while running:
- The supervisor can gracefully trigger model compaction or restart `llama-server` with a reduced context size ($8,192 \to 4,096$) or fall back from Tier 2 to Tier 1 without losing notebook canvas state.
- See [[apple-silicon-memory-budget]] for exact baseline allocation constraints.
