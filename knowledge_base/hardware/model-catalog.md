---
id: model-catalog
title: "Local Model Catalog (November 2026)"
aliases: ["Model Catalog", "Model Picker", "Supported Models"]
tags: [hardware, models, llama-cpp, gguf, catalog]
created: 2026-11-27
updated: 2026-11-27
status: stable
prerequisites:
  - "[[hardware-profiling-and-memory-matrix]]"
related_docs:
  - "[[llama-server-supervisor]]"
  - "[[llm-streaming-and-ipc-protocol]]"
  - "[[grounded-prompt-specification]]"
  - "[[model-benchmarks-and-evaluations]]"
affected_components:
  - "src-tauri/src/models.rs"
  - "src-tauri/src/profiler/mod.rs"
  - "src/components/profile/ProfileModal.tsx"
summary: >-
  The GGUF models offered in the model picker, why each was chosen, how the recommended model is
  picked from total RAM, and how each model's thinking mode is controlled. Every repo, filename and
  size was verified against the Hugging Face API on 2026-11-27.
---

# Local Model Catalog

Source of truth: `src-tauri/src/models.rs` (`catalog()`). The UI (`ProfileModal.tsx`) renders whatever the backend returns.

## Catalog

| id | Model | Tier | File (Q4) | Min RAM | Thinking | Picker label |
| :--- | :--- | :--- | ---: | ---: | :--- | :--- |
| `qwen3.5-2b` | Qwen3.5 2B | lean | 1.28 GB | 6 GB | toggle | Smallest and fastest |
| `qwen3.5-4b` | Qwen3.5 4B | lean | 2.74 GB | 8 GB | toggle | Fast everyday Q&A |
| `gemma-4-e4b` | Gemma 4 E4B | lean | 4.98 GB | 10 GB | toggle | Natural, readable prose |
| **`qwen3.5-9b`** | **Qwen3.5 9B** (default) | standard | 5.68 GB | 12 GB | toggle | Best all-rounder for 16 GB |
| `gemma-4-12b` | Gemma 4 12B | standard | 7.12 GB | 16 GB | toggle | Long-form writing & summaries |
| `deepseek-r1-0528-qwen3-8b` | DeepSeek R1 0528 (Qwen3 8B) | standard | 5.03 GB | 12 GB | always | Step-by-step reasoning & math |
| `granite-4.1-8b` | Granite 4.1 8B | standard | 5.35 GB | 12 GB | none | Concise, literal answers |
| `gpt-oss-20b` | gpt-oss 20B | max | 11.62 GB | 24 GB | always (effort) | Fast reasoning (MoE) |
| `qwen3.8-27b` | Qwen3.8 27B | max | 16.56 GB | 32 GB | toggle | Strongest overall |
| `gemma-4-26b-a4b` | Gemma 4 26B-A4B | max | 16.95 GB | 32 GB | toggle | Long documents (MoE) |
| `qwen3.5-35b-a3b` | Qwen3.5 35B-A3B | max | 22.02 GB | 32 GB | toggle | Big but fast (MoE) |

All files come from `unsloth/*-GGUF` repos (Q4_K_M, or UD-Q4_K_M where Unsloth ships only dynamic quants).
Legacy entries (`qwen-2.5-7b`, `deepseek-r1-7b`) are kept only so existing downloads remain usable and deletable; they are hidden unless the file is on disk.

## Selection notes

- **Qwen is the default family.** Qwen3.5 (Feb–Mar 2026) replaced Qwen2.5/Qwen3 at every small size. The grounded prompt was verified end-to-end on Qwen2.5 7B (`sidecar::tests::test_grounded_stream_cites_sources`); run that test again after installing Qwen3.5 9B. Qwen3.8 27B (Aug 2026) is the newest open dense Qwen; Alibaba has not released a small Qwen3.8 or any Qwen 4 weights.
- **DeepSeek has no new small model.** DeepSeek's 2026 releases (V4-Flash, V4-Pro, V4.1-Flash) are ~500 GB MoE checkpoints. The only laptop-sized DeepSeek model remains `DeepSeek-R1-0528-Qwen3-8B` (May 2025), which supersedes the R1-Distill models from January 2025.
- **Removed:** Llama 3.x, Mistral 7B v0.3, Gemma 2, SmolLM2 and all Qwen2.5 sizes. Each has a strictly better replacement in the same memory budget.
- **Not included:** Ministral 3 (Dec 2025) overlaps Qwen3.5 9B / Gemma 4 12B in size and was left out to keep the list short; Qwen3.8-Flash-Next (125B MoE) and anything needing more than 32 GB RAM are out of scope.
- **No benchmark numbers in the UI.** The previous catalog showed MMLU/GSM8K figures that were not measured on our quantizations. The picker now shows facts we can stand behind: file size, the RAM it needs, thinking support and a one-line purpose.

## Recommendation (by total RAM)

`models::recommended_for_ram(total_ram_gb)`:

| Total RAM | Recommended |
| :--- | :--- |
| < 12 GB | Qwen3.5 4B |
| 12–32 GB | Qwen3.5 9B |
| ≥ 32 GB | Qwen3.8 27B |

Total RAM is used rather than available RAM, which swings with whatever else is open.
The picker groups models into *Recommended*, *Also fits* (`total ≥ min_ram`, or within `size + 5 GB`) and *Needs more memory*.

## Thinking control

`ReasoningMode` per model, applied in `GenerationOptions::for_mode` (`generation/mod.rs`):

| Mode | Models | Request field |
| :--- | :--- | :--- |
| `toggle` | Qwen3.5, Qwen3.8, Gemma 4 | `chat_template_kwargs: {"enable_thinking": <bool>}` |
| `always` | DeepSeek R1 0528 | none (cannot be disabled) |
| `always` (effort) | gpt-oss | `reasoning_effort: "low" \| "high"` |
| `none` | Granite 4.1 | none |

The chat's brain toggle is only shown when the loaded model is `toggle` (enabled) or `always` (shown locked on).
Sampling follows the Qwen model cards: non-thinking `temp 0.7 / top_p 0.8 / top_k 20 / presence 1.0` (grounded answers use `temp 0.3`); thinking `temp 0.6–0.8 / top_p 0.95 / presence 0`.

## Active model persistence

The chosen model id is stored in the SQLite `settings` table under `active_model_id` ([[sqlite-app-state-schema]]).
`models::resolve_active_model()` returns the stored model if its file exists, else the first installed model in catalog order, else `None` (UI shows "No model yet").
When the first download completes, the app activates it automatically.
