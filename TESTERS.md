# Alexandria alpha: notes for testers

Thanks for trying Alexandria. It's an early alpha for a few friends, so expect rough edges and please tell me about them.

## What it is

A private research notebook. You ask questions and get answers written from a built-in library of about 10,000 essential Wikipedia articles, each with citations you can click to read the source. Everything runs on your Mac: after the one-time setup, no questions, notes or documents leave your computer.

## What you need

- A Mac with Apple Silicon (M1 or later) on macOS 13.3 or newer. Intel Macs won't work.
- 16 GB of memory recommended. 8 GB works with a smaller model.
- About 10 GB of free disk space.

## Installing

1. Open `Alexandria_0.1.0_alpha_aarch64.dmg` and drag **Alexandria** into **Applications**.
2. Open Alexandria. macOS will refuse the first time, because this alpha isn't signed with an Apple developer certificate yet.
3. Open **System Settings → Privacy & Security**, scroll down to the message about Alexandria, and click **Open Anyway**. You only need to do this once.

   If you see *"Alexandria is damaged and can't be opened"* instead, run this once in Terminal:
   ```
   xattr -dr com.apple.quarantine /Applications/Alexandria.app
   ```

## First run

A **Set up Alexandria** window lists three things:

| | Size | Where from |
| :--- | :--- | :--- |
| Wikipedia library | included | installed from inside the app |
| Search by meaning | ~640 MB | Hugging Face (public model files) |
| Language model | ~2–6 GB depending on your Mac | Hugging Face (public model files) |

Click **Download**. You can keep using the app while the downloads finish, and **Pause** resumes later. These are the only network connections Alexandria makes. There is no account and no telemetry.

## Things to try

- Ask a question in the chat on the right. Hover over a `[1]` citation to read the passage, or click it to open the article.
- Pin articles as sources (left sidebar), then switch the chat to answer only from your pinned sources.
- Write notes in the middle pane. Select text to **Cite** it.
- **Export** (the download icon above a note) saves it as Markdown in your Downloads folder, with its sources listed.

## Known limitations

- The library is Wikipedia's ~10,000 "Vital Articles", not all of Wikipedia, so niche topics may be missing.
- Answers come from a small local model. Check the citations, especially for numbers and dates.
- The first question after launch is slower while the model loads.

## Reporting problems

Tell me what you did, what you expected, and what happened. A screenshot helps. If the app misbehaves, these files are useful:

- `~/Library/Application Support/com.alexandria.app/llama-server.log`

## Your data

Notes, notebooks and chats are stored in `~/Library/Application Support/com.alexandria.app/app_state.sqlite`. Before an update changes its format, Alexandria saves a backup copy next to it.

**Uninstalling:** delete Alexandria from Applications, and delete that folder to remove the library, models and your notes.

## Licence of the library

The library is adapted from English Wikipedia (text © Wikipedia contributors) and is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each article view links to the exact revision and its authors. Alexandria is not affiliated with or endorsed by the Wikimedia Foundation.

Please don't share the app beyond the people I sent it to yet.
