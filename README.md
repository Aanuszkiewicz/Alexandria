<p align="center">
  <img src="public/alexandria-icon.png" width="112" alt="Alexandria app icon">
</p>

<h1 align="center">Alexandria</h1>

<p align="center"><strong>Own your library.</strong></p>

<p align="center">
  An open-source research notebook that runs entirely on your Mac.<br>
  No account, no cloud, no subscription.
</p>

<p align="center">
  <img alt="Status: beta" src="https://img.shields.io/badge/status-beta-d97706">
  <img alt="macOS on Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-111827?logo=apple&logoColor=white">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-backend-B7410E?logo=rust&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white">
  <img alt="llama.cpp" src="https://img.shields.io/badge/llama.cpp-local%20models-4B5563">
</p>

<p align="center">
  <img src="docs/media/alexandria-demo.gif" width="900" alt="Alexandria demo: a question about gladiators is answered from six pinned Wikipedia articles with numbered citations; hovering a citation shows its source passage and opens the Gladiator article at that passage. Then a quick question to the model, dark mode, the model settings and the notebook switcher.">
</p>
<p align="center"><sub>A real session, sped up: waits for the model are shortened and typing and streaming run faster than real time.</sub></p>

---

## Why Alexandria

- **Every answer shows its work.** Answers cite numbered passages from your library. Hover a `[n]` to read the source text, or open the full article.
- **It stays on your Mac.** The library, the search index and the language model all run locally. It goes online only to download the library and models you choose and to check for a new version (which you can turn off). There is no account and no telemetry, and your questions, notes and documents never leave the machine.
- **A real library.** It comes with Wikipedia Small, the 10,011 Vital Articles in full: 293,101 passages, each credited to the exact revision it came from.
- **Notes that keep their sources.** Send an answer to a note, select your own sentence and press **Cite** to find the passage that supports it, then export the note as Markdown with a Sources list.

## Try the beta

You need a Mac with Apple Silicon (M1 or later) on macOS 13.3 or later, and about 25 GB of free disk space for the build. 16 GB of memory is recommended; 8 GB works with a smaller model. A ready-made, notarized app will come with the full release.

```bash
git clone https://github.com/Aanuszkiewicz/Alexandria.git
cd Alexandria
./install.sh
```

The script asks before installing any missing build tool (Node.js, Rust, Protocol Buffers), downloads the model engine and checks it against its published checksum, builds the app and puts it in Applications. The first build can take 10 to 20 minutes. Because the app is built on your own Mac, macOS opens it without a security warning.

On first launch, Alexandria downloads its Wikipedia library (0.7 GB), suggests a language model that suits your Mac and lets you pick another.

Once a day the app asks GitHub whether there's a new version and shows a notice if so (turn this off in **Settings → System**). To update, quit the app and run `git pull && ./install.sh`; your notes, chats and models are kept.

**To uninstall,** quit the app and run `./uninstall.sh` in the folder you cloned. It lists what it will remove and asks first, and it keeps your notes and chats unless you say otherwise.

**Found a problem?** **Settings → System → Report a problem** prepares a report you can post as a [GitHub issue](https://github.com/Aanuszkiewicz/Alexandria/issues).

## Features

- **Notebooks:** like NotebookLM, but offline. Each has its own sources, notes and chats.
- **Your own documents:** add `.pdf`, `.md` and `.txt` files, and answers search and cite them alongside Wikipedia.
- **Answers that check themselves:** each cited sentence is read back against its source, and corrected or marked uncertain when they don't match. Works with Qwen3.5 9B.
- **Notes with citations:** select text to **Cite** the passage behind it, or **Verify** it against the closest ones.
- **Notes from chat:** ask it to "create a note on…" and the answer lands in your notebook, citations included.
- **Many chats at once:** answers keep being written while you move around. ⌘K finds any chat.
- **Your choice of model:** pick from a catalog of local models that shows which ones fit your Mac's memory.
- **Search by meaning as well as keywords:** both run on your Mac.

See the [full feature list](docs/features.md) for the details.

## What's next

- **A ready-made app:** signed and notarized, so there's nothing to build.
- **Wikipedia Medium:** the introduction to every English article, plus the 10,000 most essential in full. Today's library, Wikipedia Small, has only the essential ones.

Wikipedia Large, every article in full, may follow if it can be made small enough to be practical.

## The library

Alpha builds (`npm run build:alpha`) ship the library inside the app. Other builds download it on first run from [this repo's releases](https://github.com/Aanuszkiewicz/Alexandria/releases/tag/library-vital-en-v1-r2) and check its SHA-256. To host another, see [docs/publishing-a-library.md](docs/publishing-a-library.md).

**Licence:** the library is adapted from English Wikipedia and is released, vectors and index included, under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). `attribution.tsv` credits each article: the revision used, and its history page, which lists the authors. The app's article view shows the same credit. The library is not affiliated with or endorsed by the Wikimedia Foundation.

## Development

Alexandria is built with Tauri 2, Rust, React 19 and llama.cpp. The [development guide](docs/development.md) covers running it from source, the architecture, building a library and the benchmarks.

## License

The code is released under the [MIT License](LICENSE). The Wikipedia library the app uses is a separate work under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) (see [The library](#the-library) above).
