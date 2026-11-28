---
id: model-benchmarks-and-evaluations
title: "Model Catalog, Benchmark Metrics & Evaluation Suite"
aliases: ["Model Benchmarks", "Model Evaluations", "Benchmark Matrix", "LLM Performance"]
tags: [hardware, models, benchmarks, mmlu, math, humaneval, gpqa, speed]
created: 2026-11-11
updated: 2026-11-27
status: deprecated
prerequisites:
  - "[[hardware-profiling-and-memory-matrix]]"
  - "[[apple-silicon-memory-budget]]"
related_docs:
  - "[[grounded-prompt-specification]]"
  - "[[llama-server-supervisor]]"
affected_components:
  - "src-tauri/src/lib.rs"
  - "src/types/index.ts"
  - "src/services/tauri.ts"
  - "src/components/profile/ProfileModal.tsx"
summary: >-
  Standardized benchmark metrics (MMLU, GSM8K, MATH, HumanEval, GPQA, and inference throughput)
  for all models across Alexandria's three hardware tiers, surfaced directly within the UI.
---

# Model Benchmarks (deprecated)

> **Superseded by [[model-catalog]] (2026-11-27).** The table that used to live here listed MMLU/GSM8K/MATH/HumanEval/GPQA scores for Qwen2.5, Llama 3.x, Mistral 7B, Gemma 2 and the January 2025 DeepSeek-R1 distills. Those models were replaced, and the scores were never measured on the quantized files Alexandria ships, so the UI no longer shows benchmark numbers.
>
> The model picker shows only verifiable facts: download size, the RAM a model needs relative to this Mac, thinking support, and a one-line purpose.
