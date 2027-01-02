# Corpus ingestion

Scripts that turn Wikipedia into chunk files for `src-tauri/examples/ingest_corpus.rs`, which embeds them and writes the library.

- `structured_wikipedia.py` — the text source. Reads Wikimedia's [Structured Wikipedia](https://huggingface.co/datasets/wikimedia/structured-wikipedia) dataset (every English article, pre-parsed into sections, 86 Parquet files, ~37 GB; snapshot of 13 May 2026) and writes passages. Needs `pyarrow`.
  - `--only LIST` keeps only the listed articles; `--deep` indexes articles in full, section by section (Stratum A). Without `--deep`, articles get their lead section only (Stratum B). `--deep-list LIST` indexes the listed articles in full and the rest by lead.
  - `--articles-out` writes each article's id, title and revision for `package_library --raw` (attribution), dated to the snapshot.
  - The dataset holds a row for every revision captured during the snapshot, including vandalism reverted minutes later; only each article's newest revision is used.
  - Tables, images and galleries are left out, as are reference and navigation sections (`SKIP_SECTIONS`).
- `list_vital_articles.py` — lists Wikipedia's Vital Articles (levels 1–4, ~10,000) with level and topic, from the MediaWiki API. Only the list; the text comes from the dataset.
- `wikipedia_parser.py` — passage windowing (350 words, 50 overlap) and the skip list, shared with `structured_wikipedia.py`. Also the older parser for raw wikitext and `.xml[.bz2]` dumps, kept for reference.
- `seed_sample_corpus.py`, `seed_us_constitution.py` — write the small development corpus, `data/sample_corpus.json` (65 passages).

See [Running Ingestion & Tests](../../docs/development.md#running-ingestion--tests) in the development guide for the full commands.

## Output
- `corpus.lance`: the passages, with 256-dimensional Matryoshka (nomic-embed-text-v1.5) SQ8 vectors and a BM25 keyword index over title, section and text.
- `titles.sqlite`: article titles, for lookup and autocomplete.
