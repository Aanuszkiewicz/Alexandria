---
id: model-benchmarks-and-evaluations
title: "Model Catalog, Benchmark Metrics & Evaluation Suite"
aliases: ["Model Benchmarks", "Model Evaluations", "Benchmark Matrix", "LLM Performance"]
tags: [hardware, models, benchmarks, mmlu, math, humaneval, gpqa, speed]
created: 2026-11-11
updated: 2026-11-11
status: stable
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

# Model Catalog, Benchmark Metrics & Evaluation Suite

Alexandria exposes a multi-tier local model catalog spanning DeepSeek R1, Qwen 2.5, Llama 3, Mistral, and Gemma 2 architectures. Each model in the catalog is paired with standardized empirical benchmark scores to guide user selection according to their local hardware budget and reasoning requirements.

---

## Benchmark Metrics Definition

1. **MMLU (Massive Multitask Language Understanding):**
   - Measures broad domain knowledge across 57 academic subjects including humanities, social sciences, STEM, and professional ethics.
   - Evaluated under 5-shot prompts.
2. **GSM8K (Grade School Math 8K):**
   - Evaluates multi-step mathematical word problem reasoning and arithmetic accuracy.
3. **MATH (Hendrycks Competition Math):**
   - Frontier mathematical benchmark covering algebra, calculus, number theory, and geometry.
   - Distinguishes reasoning models (such as DeepSeek R1) that perform chain-of-thought derivations.
4. **HumanEval (Python Code Generation):**
   - Standard code synthesis benchmark measuring function completion passing unit tests (`pass@1`).
5. **GPQA (Google-Proof Q&A - Diamond):**
   - Graduate-level science and research questions authored by domain experts designed to be unsearchable by simple keyword lookups.
6. **Inference Throughput (Tokens/Second):**
   - Estimated sustained generation speed running on Apple Silicon unified memory (Metal) or modern local GPU acceleration.

---

## Model Benchmark Reference Table

| Model ID | Architecture | Tier | MMLU | GSM8K | MATH | HumanEval | GPQA | Est. Speed | Key Strengths |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `deepseek-r1-1.5b` | DeepSeek R1 | Tier 1 (Lean) | 65.4% | 84.1% | 68.3% | 62.8% | 32.8% | ~62 t/s | Extreme reasoning efficiency in a tiny 1.5B footprint. |
| `qwen-2.5-3b` | Qwen 2.5 | Tier 1 (Lean) | 68.4% | 79.2% | 54.1% | 65.2% | 35.2% | ~55 t/s | Fast multilingual synthesis, concise summarizing. |
| `llama-3.2-3b` | Llama 3.2 | Tier 1 (Lean) | 63.4% | 77.0% | 48.0% | 61.0% | 32.5% | ~56 t/s | Meta edge model, agile dialogue, low latency. |
| `smollm2-1.7b` | SmolLM2 | Tier 1 (Lean) | 57.2% | 63.5% | 38.0% | 52.4% | 27.0% | ~72 t/s | Ultra-compact sub-second generation for low RAM. |
| `deepseek-r1-7b` | DeepSeek R1 | Tier 2 (Standard) | 77.4% | 92.8% | 82.3% | 78.0% | 49.1% | ~38 t/s | Elite math and STEM reasoning; rivals 70B models. |
| `qwen-2.5-7b` | Qwen 2.5 | Tier 2 (Baseline) | 76.2% | 85.5% | 72.8% | 81.7% | 44.5% | ~38 t/s | Default baseline: citation grounding, low hallucination. |
| `llama-3.1-8b` | Llama 3.1 | Tier 2 (Standard) | 73.0% | 84.5% | 51.9% | 72.6% | 40.8% | ~35 t/s | Broad world knowledge, natural long-form prose. |
| `mistral-7b` | Mistral | Tier 2 (Standard) | 70.5% | 78.4% | 46.2% | 68.3% | 39.0% | ~40 t/s | Concise European multilingual discipline. |
| `gemma-2-9b` | Gemma 2 | Tier 2 (Standard) | 75.3% | 83.1% | 56.4% | 71.3% | 42.0% | ~30 t/s | DeepMind sliding-window attention, rich factual recall. |
| `deepseek-r1-14b` | DeepSeek R1 | Tier 3 (Max) | 80.8% | 94.6% | 89.2% | 83.5% | 56.2% | ~21 t/s | Frontier mathematical and multi-step proof verification. |
| `qwen-2.5-14b` | Qwen 2.5 | Tier 3 (Max) | 81.2% | 89.7% | 80.2% | 84.8% | 53.8% | ~22 t/s | Heavyweight generalist with 16k context retention. |
| `deepseek-r1-8b` | DeepSeek R1 | Tier 3 (Max) | 74.8% | 89.1% | 76.5% | 75.6% | 46.7% | ~34 t/s | DeepSeek R1 logic on Meta Llama 3.1 architecture. |

---

## Interactive UI Presentation

In the Alexandria Model Library tab (`ProfileModal.tsx`), each model card features:
1. **Collapsed Mini Stats:** Quick badge display showing MMLU, MATH, and Tokens/sec throughput.
2. **Expandable Benchmarks Dropdown:** Unfolds within the non-collapsing modal container, displaying 5-column color-coded visual progress meters, RAM and context constraints, and architectural strength highlights.
3. **Compare All Toggle:** Allows researchers to open all benchmarks simultaneously for side-by-side evaluation across models without modal jumping.
