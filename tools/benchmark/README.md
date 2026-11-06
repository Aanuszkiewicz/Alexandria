# Empirical Verification & Benchmarking Suite

This suite evaluates the four empirical open questions defined in the system specification:

1. **Tantivy RSS Memory Footprint:** Measures resident memory over 9.5M indexed records during 1,000 synthetic queries.
2. **DirectML Throughput & Stability:** Benchmarks Qwen2.5-7B across AMD Radeon, Intel Arc, and NVIDIA RTX GPUs.
3. **Matryoshka Truncation Recall:** Compares MRR@10 between 768-dim baseline and 256-dim SQ8 embeddings on TriviaQA / Natural Questions.
4. **macOS Metal KV-Cache Fragmentation:** Probes `vm_stat` and `memory_pressure` under sustained 8,192-token context streaming.

See [[open-empirical-verification-items]] for full protocols.
