# Corpus Ingestion Worker (Blueprint B)

This directory contains ingestion utilities for downloading and parsing Wikipedia multi-stream dumps into Stratum A (top 550k deep articles) and Stratum B (6.25M lead paragraphs).

## Schema & Output
- `corpus.lance`: 256-dimensional MRL SQ8 vector table.
- `tantivy_index/`: Inverted BM25 index with boosted title/section fields.

See [[stratified-corpus-storage]] for complete pipeline specifications.
