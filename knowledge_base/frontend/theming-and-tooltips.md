---
id: theming-and-tooltips
title: "Light/Dark Theming, Design Tokens & Tooltips"
aliases: ["Theme", "Dark Mode", "Light Mode", "Design Tokens", "Tooltips"]
tags: [frontend, tailwind, design-system, accessibility]
created: 2026-11-27
updated: 2026-11-27
status: stable
prerequisites:
  - "[[tri-pane-notebooklm-ui]]"
related_docs:
  - "[[tiptap-editor-and-citation-chips]]"
affected_components:
  - "src/index.css"
  - "src/styles/palette.css"
  - "tailwind.config.js"
  - "src/lib/theme.ts"
  - "src/components/common/Tooltip.tsx"
summary: >-
  How Alexandria supports light and dark mode with one set of Tailwind classes, the semantic color
  tokens components must use, and the tooltip-first UI convention (icons + short hover labels
  instead of explanatory copy).
---

# Theming, Tokens & Tooltips

## How the theme switch works

- Dark is the default token set (`:root` in `src/index.css`). `<html class="light">` swaps every token.
- `src/lib/theme.ts` stores the preference (`light | dark | system`) in `localStorage['alexandria_theme']`. `initTheme()` runs in `main.tsx` before React renders, so there is no flash. Until the user clicks the header toggle, the app follows the OS (`prefers-color-scheme`); the toggle then pins light or dark.
- All tokens are space-separated RGB (`--panel: 18 19 23`) so Tailwind opacity modifiers work: `bg-studio-card/60`.

## Semantic tokens (use these)

| Class | Meaning |
| :--- | :--- |
| `bg-studio-bg` | App background (editor canvas) |
| `bg-studio-panel` | Sidebars, header, popovers, modals |
| `bg-studio-card` | Hover/active rows, chips, input wells |
| `border-studio-border` / `border-studio-border-subtle` | Dividers |
| `text-studio-strong` | Titles and emphasized text (replaces `text-white`) |
| `text-studio-text` | Body text |
| `text-studio-muted` | Secondary text and idle icons |
| `bg-studio-accent`, `text-studio-accent-fg` | The single accent (amber). Use sparingly: active state, citations, primary button |

Do **not** use `text-white`/`bg-black` for UI chrome. `text-white` is only correct on a solid `bg-studio-accent` button.

## Palette mirroring (safety net)

`src/styles/palette.css` (generated from Tailwind's palette) exposes `amber/emerald/red/rose/blue/purple/slate/gray` as CSS variables. In light mode the scale is mirrored (`300↔700`, `400→600`, `900→100`, `950→50`), so a class written for dark backgrounds (`text-amber-300`, `bg-emerald-950/20`) stays legible on light ones. Prefer semantic tokens in new code; status colors (`text-emerald-400` for "ready", `text-red-400` for errors) are fine.

## Typography

`.doc` (in `index.css`) styles both the TipTap editor and rendered Markdown so they look identical: 15px / 1.7 for notes and sources, `.doc-compact` (13px) for chat. Headings use `--strong`; citations use `.cite-chip`.

## Tooltip-first UI convention

The UI should be read at a glance, not studied:

1. **Icons with tooltips, not labelled buttons.** Toolbar actions use `<IconButton label="…" kbd="⌘J">` from `src/components/common/Tooltip.tsx`. The label becomes the tooltip and the `aria-label`.
2. **Tooltip text is 1–6 words.** If it needs a sentence, the feature needs a better default.
3. **No explanatory paragraphs in panels.** Empty states get one title line, one short line, and (where useful) clickable suggestions.
4. **No internal jargon in the UI.** "RRF score", "Stratum A", "SQLite", "airgap" etc. stay in this knowledge base. Users see "sources", "library", "passages".
5. **Destructive actions confirm in place.** First click arms (icon turns red, tooltip "Click again to delete"), second click within 3 s acts. No `window.confirm()` / `window.prompt()` — neither works in the Tauri webview.

`Tip` renders through a portal with viewport-aware placement, so it is never clipped by scroll containers. Citation hover cards (`CitationChip`) use the same approach.
