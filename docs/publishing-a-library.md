# Publishing a library

How to host a built library so the app can download it on first run (**Set up Alexandria**). Build and package the library first: see [Running Ingestion & Tests](../README.md#5-running-ingestion--tests) in the README.

Alpha builds (`npm run build:alpha`) ship the library inside the app. Otherwise the app downloads it on first run (**Set up Alexandria**). Downloads resume after interruption, are checked against a SHA-256, and are swapped in only once complete. Libraries are hosted as a public Hugging Face dataset:

```bash
pip install -U huggingface_hub && hf auth login
hf repo create <user>/alexandria-library --repo-type dataset
hf upload <user>/alexandria-library data/dist/vital-en-v1 . --repo-type dataset \
    --include README.md LICENSE attribution.tsv
hf upload <user>/alexandria-library data/dist/vital-en-v1.tar vital-en-v1.tar --repo-type dataset
```

Then set `DEFAULT_LIBRARY.url` in `src-tauri/src/library.rs` to the commit-pinned URL
(`https://huggingface.co/datasets/<user>/alexandria-library/resolve/<commit>/vital-en-v1.tar`).
`size` and `sha256` come from the packager's output. To test against another server, set
`ALEXANDRIA_LIBRARY_URL`; `examples/library_install_check.rs` exercises pause, resume and install.
