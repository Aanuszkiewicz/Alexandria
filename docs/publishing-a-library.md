# Publishing a library

How to host a built library so the app can download it on first run (**Set up Alexandria**). Build and package the library first: see [Running Ingestion & Tests](development.md#running-ingestion--tests) in the development guide.

Alpha builds (`npm run build:alpha`) ship the library inside the app. Otherwise the app downloads it on first run (**Set up Alexandria**). Downloads resume after interruption, are checked against a SHA-256, and are swapped in only once complete. The current library is a GitHub release asset (files up to 2 GB each):

```bash
cd data/dist
gh release create library-vital-en-v1-r2 vital-en-v1.tar vital-en-v1/attribution.tsv vital-en-v1/LICENSE \
    --latest=false --title "Library: Wikipedia Vital Articles (English)"
```

Give a new build of a library a new tag (`-r2`, `-r3`) rather than replacing the old file: released versions of the app check for the exact file they were made with. `--latest=false` keeps library uploads from being taken for app releases. A larger library, such as full Wikipedia, needs a public Hugging Face dataset instead:

```bash
pip install -U huggingface_hub && hf auth login
hf repo create <user>/alexandria-library --repo-type dataset
hf upload <user>/alexandria-library data/dist/vital-en-v1 . --repo-type dataset \
    --include README.md LICENSE attribution.tsv
hf upload <user>/alexandria-library data/dist/vital-en-v1.tar vital-en-v1.tar --repo-type dataset
```

Then set the library's `url` in `src-tauri/src/library.rs` to the release asset's URL, or for
Hugging Face the commit-pinned one (`https://huggingface.co/datasets/<user>/alexandria-library/resolve/<commit>/vital-en-v1.tar`).
`size` and `sha256` come from the packager's output. To test against another server, set
`ALEXANDRIA_LIBRARY_URL`; `examples/library_install_check.rs` exercises pause, resume and install.
