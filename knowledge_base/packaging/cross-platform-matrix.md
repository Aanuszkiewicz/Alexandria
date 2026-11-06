---
id: cross-platform-matrix
title: "Cross-Platform Packaging Matrix & Acceleration Backends"
aliases: ["Packaging Matrix", "Distribution", "Cross-Platform"]
tags: [packaging, distribution, cross-platform, metal, directml, cuda, vulkan]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[llama-server-supervisor]]"
  - "[[open-empirical-verification-items]]"
affected_components:
  - "src-tauri/"
  - ".github/workflows/"
summary: >-
  Target operating systems, architecture matrices, sidecar binary packaging,
  acceleration backends, and installer artifact formats.
---

# Cross-Platform Packaging Matrix

The application ships standalone desktop bundles targeting macOS, Windows, and Linux. Acceleration backends and sidecar payloads are tailored to each platform.

## Packaging Matrix

| Target OS | Target Architecture | LLM Sidecar Binary | Acceleration Backend | Installer Artifact |
| :--- | :--- | :--- | :--- | :--- |
| **macOS** | `aarch64` (Apple Silicon) | `llama-server-aarch64-apple-darwin` | Apple Metal API (Zero-copy unified memory) | Signed & notarized `.dmg` |
| **macOS** | `x86_64` (Intel Legacy) | `llama-server-x86_64-apple-darwin` | CPU (AVX2 / Accelerate framework) | Signed & notarized `.dmg` |
| **Windows** | `x86_64` | `llama-server-x86_64-pc-windows-msvc.exe` | Dual binary payload: Auto-routes to CUDA 12.x or DirectML / CPU | Self-extracting `.msi` |
| **Linux** | `x86_64` | `llama-server-x86_64-unknown-linux-gnu` | Dynamic runtime selection: CUDA, ROCm, or Vulkan fallback | Universal `.AppImage` / `.deb` |

## Pre-Compiled Corpus Distribution

- The full indexed package (`corpus.lance` ~7.5 GB + `tantivy_index` ~4.5 GB + ONNX models ~180 MB + Tier 2 GGUF ~4.7 GB) total ~16.8 GB download payload.
- Chunked into 2 GB verifiable parts with SHA-256 checksums.
- First-run setup wizard supports pause/resume HTTP range downloading or importing from an external directory/drive.
