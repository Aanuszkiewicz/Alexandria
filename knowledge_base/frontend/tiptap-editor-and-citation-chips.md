---
id: tiptap-editor-and-citation-chips
title: "TipTap Block Editor, Interactive Citation Badges & Wikilinks"
aliases: ["TipTap Editor", "Citation Chips", "Evidence Card"]
tags: [frontend, tiptap, editor, citations, wikilinks]
created: 2026-11-06
updated: 2026-11-06
status: stable
prerequisites:
  - "[[tri-pane-notebooklm-ui]]"
related_docs:
  - "[[grounded-prompt-specification]]"
affected_components:
  - "src/components/editor/"
summary: >-
  TipTap editor extension architecture: custom citation chip inline nodes [1],
  interactive Evidence Card popovers, and [[Wikilink]] autocompletion.
---

# TipTap Block Editor & Citation Chips

The editor canvas uses the **TipTap** (ProseMirror-based) headless rich text framework, configured with custom node extensions for grounded research.

## Custom Node: `CitationBadge`

- **Matching Pattern:** Regex matching `\[(\d+)\]`.
- **Rendered Node:** An inline, non-editable chip/badge (e.g. `[1]`, `[2]`).
- **Interactive State:**
  - **Hover:** Displays a floating tooltip with the source article title and section.
  - **Click:** Opens the **Evidence Card Drawer / Modal**, displaying:
    - Target Wikipedia Article Title
    - Section Breadcrumb (e.g. `Instruments > NIRCam`)
    - Exact passage chunk text
    - Relevance / RRF score
    - Button to open full Wikipedia article view in an overlay drawer.

## Custom Node: `WikiLink`

- **Syntax:** `[[Article Name]]` or `[[Article Name|Display Alias]]`.
- **Autocomplete Mechanism:** Typing `[[` triggers an asynchronous popup querying Tantivy for matching Wikipedia article titles in real time.
- **Click Behavior:** Navigates to or pins the corresponding Wikipedia entry in the Sources Drawer.

## LaTeX Math Rendering Engine (KaTeX)

Both Preview Mode and Research Chat utilize an embedded **KaTeX** math engine (`src/components/common/MarkdownMathView.tsx`) with zero-latency client-side rendering:
1. **Display Math Blocks (`$$ ... $$`):**
   - Centered mathematical display equations with overflow scroll protection (`.math-block-container`).
   - Supports multiline blocks, fractions, summations, integrals, Greek symbols, and matrices.
2. **Inline Math (`$ ... $`):**
   - Evaluates LaTeX expressions inline (e.g. `$E=mc^2$`, `$\sigma(T)$`) while safely discriminating against currency figures (`$100`).
3. **Typography & Styling:** Bundled with KaTeX webfonts (`KaTeX_Main`, `KaTeX_Math`, `KaTeX_AMS`) styled for dark-scholar contrast (`#fef3c7` display math glow).

## Tri-Mode Canvas Architecture

The canvas supports three synchronized views:
1. **Preview:** Read-only rendered view highlighting interactive `[1]` citation chips, `[[WikiLinks]]`, and full **KaTeX LaTeX math equations**. Double-clicking anywhere on the preview canvas automatically switches to the TipTap editor.
2. **TipTap (Rich WYSIWYG):** Visual editor using ProseMirror nodes, bidirectional HTML/Markdown synchronization, and formatted text editing.
3. **Markdown:** Direct access to raw Markdown source code with instant bidirectional state synchronization.

## Export & Portability

- The canvas natively serializes to standard GitHub Flavored Markdown (GFM).
- Citations serialize as standard Markdown footnotes (`[^1]`) or numbered bracket annotations (`[1]`) with a bibliographic reference section appended at the bottom.
