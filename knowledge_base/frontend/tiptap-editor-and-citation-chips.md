---
id: tiptap-editor-and-citation-chips
title: "TipTap Block Editor, Interactive Citation Badges & Wikilinks"
aliases: ["TipTap Editor", "Citation Chips", "Evidence Card"]
tags: [frontend, tiptap, editor, citations, wikilinks]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[tri-pane-notebooklm-ui]]"
related_docs:
  - "[[theming-and-tooltips]]"
  - "[[grounded-prompt-specification]]"
affected_components:
  - "src/components/common/CitationHoverCard.tsx"
  - "src/lib/markdown.ts"
  - "src/components/editor/"
  - "src/components/common/"
summary: >-
  TipTap editor extension architecture: custom citation chip inline nodes [1],
  interactive In-line Citation Hover Cards, Notion/Medium-style Floating Contextual
  Selection Bubble, and [[Wikilink]] autocompletion.
---

# TipTap Editor & Citation Chips

## Storage format: Markdown, converted with `marked` + `turndown`

Notes are stored as Markdown. TipTap edits HTML, so `src/lib/markdown.ts` bridges the two:

- `markdownToHtml`: `marked` (GFM) with extensions for `$$…$$` → `div[data-type=math-block]`, `$…$` → `span[data-type=math-inline]` (not before a digit, so "$5 and $10" stays text) and `[n]` → `span[data-type=citation-badge]`.
- `htmlToMarkdown`: `turndown` with rules for citations, strikethrough and tight lists (`- item`, `1. item`, 2-space nesting). Math nodes are empty elements, which turndown drops before custom rules run, so they're swapped for placeholders before conversion and restored after. `[`/`]` are not escaped (citations and `[[WikiLinks]]`).
- Round trips are stable: `htmlToMarkdown(markdownToHtml(x))` is a fixed point for headings, nested and ordered lists, links, inline/block math, citations, WikiLinks, quotes and fenced code.

The previous hand-written converter dropped lists and links on every save.

## Editor component (`NotebookCanvas.tsx`)

- One editor per open document (`key = kind:id`). External changes (e.g. *Add to note* from chat) are applied with `setContent` deferred to a microtask, and only when the Markdown differs from what the editor last emitted, so typing never resets the cursor.
- The editor stays **mounted** in Markdown and Reading modes (hidden with CSS). Unmounting TipTap's `BubbleMenu` crashes React (`removeChild`), and keeping it mounted preserves undo history.
- New notes open with the cursor at the end (`autofocus: 'end'`).
- Extensions: StarterKit, Link (autolink), MathBlock/MathInline, `CitationExtension`, and a `WikiLinks` ProseMirror plugin that decorates `[[Title]]` and opens it on ⌘-click.

## Selection bubble

Shown in Edit mode when more than 2 characters are selected:
- **Cite**: finds the best library passage for the selection and inserts a `[n]` chip right after it. The passage is added to the notebook's citation registry (reusing its number if it is already there).
- **Verify**: shows the 3 closest library passages in a panel, each with *Open* and *Cite*. It never claims "verified"; with no match it says to treat the claim as unverified.
- Bold, Italic, Heading, Bullet list, Code.

## Citation chips (`CitationChip`)

- Rendered in notes (TipTap node view), Reading mode and chat (`MarkdownMathView`), all using `.cite-chip` styling.
- Hover shows a portal-rendered card: article, section, passage, then *Copy quote*, *Pin source*, *Open*. Click opens the passage in the center pane.
- Numbers resolve against the notebook's persisted registry (`settings.evidence:<notebookId>`). An unknown number renders as a dashed "missing" chip with a tooltip instead of a broken link.

## Rendering Markdown (`MarkdownMathView`)

Renders `marked`'s token tree directly to React (not HTML strings), so citation chips and WikiLinks stay interactive. Supports headings, paragraphs, nested/ordered lists, tables, quotes, code blocks with a copy button, KaTeX inline/display math, links, `[[WikiLinks]]` (click opens the article) and `[n]` citations.

## Drag & drop into the editor

Every draggable item sets `text/plain` to `[[Title]]` (see `src/lib/dnd.ts`), so dropping a source or note into the editor inserts a WikiLink. The old payload `alexandria-article:<title>` leaked into notes.
