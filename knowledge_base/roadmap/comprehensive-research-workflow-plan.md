---
id: comprehensive-research-workflow-plan
title: "Alexandria Comprehensive Research Workflow Audit, Architectural Plan & Expansion Roadmap"
aliases: ["Workflow Plan", "Product Roadmap", "Research Workflow Audit"]
tags: [roadmap, architecture, workflow, notebooklm, features]
created: 2026-11-13
updated: 2026-11-13
status: stable
prerequisites:
  - "[[system-overview]]"
  - "[[tri-pane-notebooklm-ui]]"
related_docs:
  - "[[llm-streaming-and-ipc-protocol]]"
  - "[[tiptap-editor-and-citation-chips]]"
affected_components:
  - "src/components/"
  - "src/App.tsx"
  - "src-tauri/src/"
summary: >-
  Systematic audit of existing Alexandria capabilities against researcher workflow requirements.
  Plans implemented UX refinements and outlines five high-value feature expansions for a complete knowledge synthesis lifecycle.
---

# Alexandria Research Workflow: Audit, Plan & Expansion

## 1. Executive Workflow Audit

| Subsystem | Previous State | Implemented Correction | Workflow Impact |
| :--- | :--- | :--- | :--- |
| **Typography & Formatting** | Bold `**Text**`, italic `*Text*`, and strikethrough `~~Text~~` rendered as raw punctuation in preview and chat. | Full recursive markdown tokenizer in `MarkdownMathView.tsx` + HTML tag conversion in TipTap `markdownToHtml` / `htmlToMarkdown`. | Clean academic publication reading experience across notes, chat, and sources. |
| **Formula Rendering** | KaTeX threw errors on formulas with `>`, showing raw `&gt;` entities. | `cleanTexForKatex` entity unescaping pass before KaTeX rendering + entity decoding in editor serializers. | Flawless mathematical typesetting for STEM inquiries ($> 8.5\text{ GPa}$, Arrhenius equations). |
| **LLM Output UX** | Full generation waited for complete HTTP response before appearing in chat. | Tauri v2 `Channel<String>` streaming SSE from `llama-server` directly to UI with animated pulsing cursor. | Immediate perceived latency reduction; feedback begins within ~150ms of token generation. |
| **Action Gating** | "Extract Citation" and "Verify Claim" were permanently active, falling back to random lines in note. | Buttons are strictly disabled until the cursor highlights text in the note. Sticky quick-action pill summons above selection. | Absolute clarity over target claim; zero ambiguous whole-note hallucination. |
| **Source Section Context** | Ingested sources showed generic `"Overview"` for all blocks, confusing structural hierarchy. | Transformed to hierarchical breadcrumbs (`Topic › Section › Sub`), with lead sections labeled `"Lead Section (Introduction)"` and Stratum A/B badges. | Immediate understanding of document structure and stratum depth. |
| **Source Controls** | Redundant "Insert to note" and "Ask chat" buttons cluttered reading view. | Removed redundant buttons; streamlined to "Pin to Scope", "Copy passage", "Copy section", and "Table of Contents". | Focused reading workspace without interface noise. |

---

## 2. The Ideal End-to-End Researcher Workflow

The core user experience of Alexandria follows a 5-phase iterative knowledge loop:

```mermaid
flowchart LR
    A["1. Explore & Ingest\n(Corpus + Pinned Sources)"] --> B["2. Inquire & Ground\n(Streaming Research Chat)"]
    B --> C["3. Compose & Synthesize\n(TipTap Notebook Canvas)"]
    C --> D["4. Verify & Cite\n(Highlight-Gated Validation)"]
    D --> E["5. Publish & Export\n(BibTeX, Markdown, PDF)"]
    E -.-> A
```

1. **Ingest & Scope:** Pin foundational articles (`[[Solid-state battery]]`) to bias hybrid search ($+0.05$ RRF boost).
2. **Explore & Chat:** Inquire about cross-domain connections with real-time streaming tokens and citation badges `[1]`.
3. **Draft & Synthesize:** Write thoughts in TipTap or markdown, inserting grounded conclusions directly into notes.
4. **Scrutinize & Verify:** Highlight any assertion to verify against Tantivy BM25 + LanceDB vector evidence.
5. **Publish:** Export structured notes with verified source bibliographies.

---

## 3. High-Value Roadmap Expansions

To elevate Alexandria from an evidence reader to a comprehensive knowledge synthesis studio, five high-value features are planned:

### Feature 1: Floating Contextual Selection Bubble
- **Concept:** When text is highlighted in TipTap, a floating bubble appears directly over the highlighted characters (similar to Medium or Notion).
- **Actions:**
  - `[ Cite ]` — Instantly looks up closest corpus evidence and appends `[[Article Name]]`.
  - `[ Verify ]` — Checks claim consistency against BM25/vector indices and highlights agreement/discrepancies.
  - `[ Expand ]` — Prompts the local LLM to draft an evidence-grounded follow-up sentence.

### Feature 2: In-line Citation Hover Cards (Inspector Popover)
- **Concept:** Hovering over any citation badge `[1]` in the note or chat pops up an interactive micro-card displaying the exact passage text, article title, section path, and RRF score.
- **Benefit:** Researchers can inspect supporting evidence in 500ms without leaving their active note or replacing the center canvas.

### Feature 3: Autocomplete for `[[WikiLinks]]` from Local Tantivy Index
- **Concept:** Typing `[[` inside TipTap or Markdown mode triggers a lightweight auto-completion menu querying Tantivy's `article_title` field in $< 5\text{ms}$.
- **Benefit:** Fluid internal linking across the 9.45M article corpus without needing to manually copy/paste titles.

### Feature 4: Multi-Source Comparison Matrix (Synthesis Canvas)
- **Concept:** Allow selecting 2 to 3 pinned sources and clicking "Compare & Contrast".
- **Benefit:** The local model extracts conflicting arguments, differing methodologies, or complementary experimental figures into a side-by-side comparative table.

### Feature 5: Academic Export Engine (BibTeX & LaTeX/PDF)
- **Concept:** One-click export of the active notebook into standard Academic Markdown, LaTeX, or BibTeX format.
- **Details:** Automatically converts `[1]` citations into standard citation keys (`\cite{wiki_fast_ion_conductor}`) and compiles a `.bib` bibliography file with Wikipedia permanent revision IDs.
