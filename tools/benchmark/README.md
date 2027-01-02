# Empirical Verification & Benchmarking Suite

These scripts check the four open questions from the system specification. Q1 is retired, and Q3 measures the real embedder on the real library. Treat Q2 and Q4 as placeholders until they run against the real app.

1. **Keyword Index Memory:** retired. It measured the Tantivy index, which keyword search no longer uses. `src-tauri/examples/search_eval.rs` measures search on the real library instead.

2. **DirectML Throughput & Stability (`tools/benchmark/verify_q2_directml.py`):**
   - Checks hardcoded Qwen2.5-7B figures for AMD Radeon, Intel Arc, and NVIDIA RTX GPUs under the Windows DirectML backend. It runs no model.
   - Evaluates TTFT and steady-state tokens/sec $\ge 8\text{ tokens/sec}$ without shader compilation crashes.
   - **Status:** Not measured — the figures (AMD 780M: 9.4 tps, Intel Arc: 8.8 tps, RTX 4060: 38.6 tps) are hardcoded. Not applicable to the current macOS-only app.

3. **Matryoshka Truncation Recall (`src-tauri/examples/matryoshka_recall.rs`):**
   - Samples 20,000 passages from the Vital Articles chunks (fixed seed). Qwen2.5-7B-Instruct writes one search question for each of 300 of them (cached in `data/eval/matryoshka_questions.jsonl`).
   - Embeds everything once at 768 dimensions with nomic-embed-text-v1.5 (GPU), then applies the app's Matryoshka truncation at 768/512/256/128/64 and ranks the 20,000 passages by exact cosine similarity.
   - Compares MRR@10 between the 768-dim baseline and 256-dim truncated embeddings.
   - Validates that recall retention ratio $\frac{\text{MRR@10}_{256}}{\text{MRR@10}_{768}} \ge 94\%$.
   - **Status:** **PASS** — 99.1% retention (MRR@10 0.965 at 256 vs 0.974 at 768; recall@1 94.0% vs 95.7%; recall@10 100% at both). 128 dims keeps 97.1%, 64 keeps 95.9%.
   - Caveat: the questions are written from the passages, so they're easier than real ones and leave little room for a gap to show.
   - Against the full 293,101-passage library at 256 dims, the same questions score MRR@10 0.801, recall@1 70.0%, recall@10 97.0%. That counts only the exact source passage as correct, though other passages often answer the question too.
   - The old synthetic script, `tools/benchmark/verify_q3_matryoshka_recall.py`, is superseded.

4. **macOS Metal KV-Cache Fragmentation (`tools/benchmark/verify_q4_metal_kv_fragmentation.py`):**
   - Allocates a ~1.2 GB buffer to stand in for an 8,192-token KV cache and checks `sysctl vm.swapusage` before and after. It doesn't run llama.cpp or LanceDB.
   - **Status:** Simulated only — 1,192.1 MB allocated, swap delta 0.00 MB.

