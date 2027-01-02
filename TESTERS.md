# Alexandria beta: notes for testers

Thanks for trying Alexandria. It's a beta, so expect rough edges and please report them. Feel free to share it.

## What it is

A private research notebook. You ask questions and get answers written from a built-in library of about 10,000 essential Wikipedia articles, each with citations you can click to read the source. Everything runs on your Mac: after the one-time setup, no questions, notes or documents leave your computer.

## What you need

- A Mac with Apple Silicon (M1 or later) on macOS 13.3 or newer. Intel Macs won't work.
- 16 GB of memory recommended. 8 GB works with a smaller model.
- About 25 GB of free disk space to build the app.

## Installing

The beta is built on your own Mac with one script, so macOS opens it without a security warning:

```bash
git clone https://github.com/Aanuszkiewicz/Alexandria.git
cd Alexandria
./install.sh
```

It asks before installing any missing build tool. The first build can take 10 to 20 minutes.

**If you were given a `.dmg` instead:** drag **Alexandria** into **Applications** and open it. macOS will refuse the first time, because that build isn't signed with an Apple developer certificate. Open **System Settings → Privacy & Security**, scroll down to the message about Alexandria and click **Open Anyway**.

## Updating

Alexandria asks GitHub once a day whether there's a new version (turn this off in **Settings → System**). To update, quit the app and run `git pull && ./install.sh` in the folder you cloned. Your notes, chats and models are kept.

## First run

A **Set up Alexandria** window lists three things:

| | Size | Where from |
| :--- | :--- | :--- |
| Wikipedia library | 0.7 GB | GitHub (included in `.dmg` builds) |
| Search by meaning | ~640 MB | Hugging Face (public model files) |
| Language model | ~3–17 GB depending on your Mac | Hugging Face (public model files) |

Click **Download**. You can keep using the app while the downloads finish, and **Pause** resumes later. Apart from the daily version check, Alexandria goes online only for downloads you start. There is no account and no telemetry.

## Things to try

- Ask a question in the chat on the right. Hover over a `[1]` citation to read the passage, or click it to open the article.
- Pin articles as sources (left sidebar), then switch the chat to answer only from your pinned sources.
- Write notes in the middle pane. Select text to **Cite** it.
- **Export** (the download icon above a note) saves it as Markdown in your Downloads folder, with its sources listed.

## Known limitations

- The library, Wikipedia Small, holds the ~10,000 "Vital Articles", not all of Wikipedia, so niche topics may be missing.
- Answers come from a small local model. Check the citations, especially for numbers and dates.
- When the library doesn't cover a question, the answer says so and may continue from general knowledge, without citations. Treat that part with more caution.
- The first question after launch is slower while the model loads.

## Reporting problems

In Alexandria, open **Settings → System → Report a problem** and create a report. It leaves out your questions, notes and documents, and nothing is sent until you post it. Paste it into a [GitHub issue](https://github.com/Aanuszkiewicz/Alexandria/issues) with what you did, what you expected and what happened. A screenshot helps.

## Your data

Notes, notebooks and chats are stored in `~/Library/Application Support/com.alexandria.app/app_state.sqlite`. Before an update changes its format, Alexandria saves a backup copy next to it.

**Uninstalling:** quit Alexandria and run `./uninstall.sh` in the folder you cloned. It asks before deleting anything, and keeps your notes and chats unless you say otherwise. If you installed from a `.dmg`, delete Alexandria from Applications, then delete that folder to remove the library, models and your notes.

## Licence of the library

The library is adapted from English Wikipedia (text © Wikipedia contributors) and is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each article view links to the exact revision and its authors. Alexandria is not affiliated with or endorsed by the Wikimedia Foundation.
