---
id: tri-pane-notebooklm-ui
title: "Tri-Pane NotebookLM-Style User Interface Specification"
aliases: ["Tri-Pane UI", "Notebook UI", "Frontend Specification"]
tags: [frontend, react, tailwind, ui, notebooklm]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[system-overview]]"
related_docs:
  - "[[model-catalog]]"
  - "[[theming-and-tooltips]]"
  - "[[tiptap-editor-and-citation-chips]]"
  - "[[grounded-prompt-specification]]"
  - "[[hardware-profiling-and-memory-matrix]]"
affected_components:
  - "src/components/chat/ResearchChat.tsx"
  - "src/components/sources/SourcesDrawer.tsx"
  - "src/components/"
  - "src/components/profile/ProfileModal.tsx"
  - "src/App.tsx"
summary: >-
  Visual layout and functional specifications for the 3-panel NotebookLM-inspired
  desktop interface: Sources Drawer, Canvas Editor, Research Chat, and top-right Profile & Diagnostics modal.
---

# Tri-Pane NotebookLM-Style UI

Alexandria is a local, offline take on NotebookLM: a **notebook** is a research project that owns its **sources** (pinned library articles), **notes**, and **chats**. Everything below is scoped to the open notebook.

Design rules live in [[theming-and-tooltips]]: light/dark tokens, icons with tooltips, no explanatory paragraphs, no internal jargon.

## Layout

```
┌ header ─────────────────────────────────────────────────────────────────────────────────┐
│ [≡] [logo] Notebook title ▾                         ● Qwen3.5 9B   [☾]  [⚙]            │
├ sidebar (256px) ─┬ center ──────────────────────────────────────┬ chat (400px) ─────────┤
│ SOURCES 2 [Pin][+]│ [📄 Note tab] [📖 Source tab ×]   ✓ [✎|<>|👁] │ Chat title ▾   [+][⇥] │
│  📖 Constitution  │                                              │                       │
│  📖 Federalist    │        Note title                            │  user bubble ▸        │
│  Library: N pass. │        Body with [1] citation chips          │  answer with [1] [2]  │
│ NOTES 3 [⇪][📁][+]│                                              │  ① Source · Section    │
│  📓 Notebook page │                                              │  [add][copy][retry]   │
│  ▸ 📁 Drafts      │                                              │ ┌───────────────────┐ │
│    📄 Timeline    │                                              │ │📎 attachments     │ │
│  📄 Reading list  │                                              │ │Ask your library…  │ │
│                   │                                              │ │[Library|Model] 🧠 ↑│ │
└───────────────────┴──────────────────────────────────────────────┴─┴───────────────────┴─┘
```

## Header
- **Sidebar toggle** (⌘\\), **notebook switcher** (title, opens [[#Notebooks dialog]]).
- **Engine pill**: status dot + model name. Green = ready, amber = loading, red = no model / error. Tooltip: "Running on this Mac. Nothing leaves your computer." Click opens Models.
- **Theme toggle** (light/dark) and **Models & system** dialog.

## Sidebar
**Sources**: pinned library articles for this notebook.
- `+` opens a title search with autocomplete from Tantivy (`search_titles`); ↑/↓/Enter to pin. An empty query lists the library.
- Scope chip **All / Pinned only**. *All*: the chat searches the whole library and pinned articles get a +0.05 RRF boost. *Pinned only*: answers use only pinned articles (`restrict_to_pinned`, see [[dual-path-hybrid-search]]).
- Row actions on hover: *Use in chat*, *Unpin*. Click opens the article in the center pane. Drag to reorder, to the chat (attach) or into the editor (inserts `[[Title]]`).
- Footer shows the real indexed passage count (`get_corpus_stats`), not a hard-coded figure.

**Notes**: the notebook page first, then folders (collapsible), then loose notes.
- Header actions: *Import .md/.txt*, *New folder*, *New note* (opens immediately with the cursor ready; no `prompt()` dialog).
- Double-click to rename inline (a leading `# Old title` heading follows the rename). Delete is two-click.
- Drag to reorder, onto a folder header to move it there, onto loose space to remove it from a folder, or onto the chat to attach.
- Dropping `.md`/`.txt` files anywhere on the sidebar imports them as notes.

## Center pane
- **Tabs**: the open note, plus an optional source tab. A source tab offers *Passage / Article*, *Use in chat* and *Pin*.
- **Save indicator** (✓ saved / spinner / dot = unsaved, ⌘S flushes) and a view switch: **Edit** (TipTap), **Markdown** (raw), **Reading** (rendered). See [[tiptap-editor-and-citation-chips]].
- **Source reader** ([[stratified-corpus-storage]]): title, section, the cited passage highlighted, a contents list for long articles, and per-passage *Quote into note* / *Copy*.

## Chat
- Thread menu (title ▾) lists this notebook's chats with relative times and two-click delete. A thread is created on the first message, so there are no empty "Research Chat 1" threads.
- **Empty state**: one line plus suggestions built from pinned sources ("Summarize X", "Compare X and Y"). With no model installed it shows a single *Choose a model* button.
- **Answers**: Markdown with citation chips (hover = passage card, click = open source), a collapsible *Reasoning* block for thinking models, the cited sources listed first ("+N more retrieved" for the rest), and *Add to note*, *Copy*, *Regenerate*. Answers that didn't come from the library are labelled *Model*; grounded questions with no matches say *No matching sources*.
- **Composer**: auto-growing textarea (Enter sends, Shift+Enter adds a newline). Attachment chips sit above it, plus a one-click *attach the open note*. Below it are the **Library / Model** mode switch and the **thinking** toggle (only for models that support it; locked on for models that always reason). While generating, the send button becomes **Stop**.
- Drops: notes/sources attach as context; plain text goes into the composer. A collapsed chat expands when something is dragged over it (⌘J toggles).

## Notebooks dialog
Search, switch (Enter opens the first match), inline rename, two-click delete (removes the notebook's notes, pins, chats and citation registry), and *New notebook*.

## Models & System dialog
See [[model-catalog]]. Models are grouped into *Recommended*, *Also fits* and *Needs more memory*, with RAM fit, download size and thinking support. Downloads show live progress, cancel and errors. The *System* tab shows the chip, memory, library size and which runners are running.

## Persistence
- SQLite ([[sqlite-app-state-schema]]): notebooks, per-notebook notes/pins/chats, the `settings` table (active model, citation registries).
- `localStorage`: theme, last notebook, last chat per notebook, chat mode, thinking, panel collapse, view mode, per-notebook scope and list order.
