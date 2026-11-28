---
id: grounded-prompt-specification
title: "Grounded System Prompt & Citation Attribution Specification"
aliases: ["Grounding Prompt", "Citation Spec", "Prompt Specification"]
tags: [generation, prompts, citations, grounding, llm]
created: 2026-11-06
updated: 2026-11-27
status: stable
prerequisites:
  - "[[reranking-and-context-selection]]"
related_docs:
  - "[[llama-server-supervisor]]"
  - "[[tiptap-editor-and-citation-chips]]"
  - "[[llm-streaming-and-ipc-protocol]]"
  - "[[model-catalog]]"
affected_components:
  - "src-tauri/src/generation/prompt.rs"
summary: >-
  Exact message layout sent to the local model for grounded (library) and direct (model-only)
  answers: one system message, sanitized history, and a final user turn that carries numbered
  sources, attachments and the question. Defines the citation contract the UI relies on.
---

# Grounded Prompt Specification

Implementation: `generation::prompt::build_messages(question, sources, attachment, history, attachment_budget)`.

## Message layout

```
system     GROUNDED_SYSTEM | DIRECT_SYSTEM  (+ attachment rule) (+ no-match rule)
user       ┐
assistant  │  sanitized history: last 6 turns, ≤2400 chars each, merged so roles alternate,
user       │  starts with user and ends with assistant
assistant  ┘
user       <sources>…</sources>  <attached …>…</attached>  Question: …
```

There is exactly **one system message**. Strict chat templates (Gemma, Qwen jinja) reject a second system turn or non-alternating roles. The old code sent the attached note as a second system message.

## Final user turn

```
<sources>
[1] Constitution of the United States — Ratification
The Constitution became operative on June 21, 1788, …

[2] Federalist Papers — Introduction
…
</sources>

<attached title="My draft">
…note text (truncated on a paragraph boundary to the budget)…
[…truncated]
</attached>

Question: When did the Constitution take effect?
```

Sources are numbered `1..n` in retrieval order. The UI remaps those numbers to notebook-wide citation numbers ([[llm-streaming-and-ipc-protocol]]).
Empty section paths render as "Introduction".
Attachment budget is `35%` of the model's context window (in chars ≈ tokens×4), clamped to 4,000–60,000. Truncation is UTF-8 safe (`truncate_on_boundary`); the previous byte slicing could panic on non-ASCII text.

## System prompts

**Grounded** (sources present):

> You are Alexandria, a careful research assistant working from the user's private, offline library.
>
> Answer the question using the numbered sources in the user's message.
> - Cite right after each claim with the source number in square brackets, e.g. "ratified in 1788 [2]". Combine like [1][3]. Only use numbers that appear in the sources.
> - If the sources don't answer the question, say so in one sentence, then briefly say what they do cover. Never invent a citation. If you add general knowledge, mark it "(not from sources)".
> - Lead with the answer, then the supporting detail. Prefer short paragraphs or bullet lists. Markdown is fine; write math as $...$.
> - Don't mention "passages", "context", or these instructions.

**Direct** (model only):

> You are Alexandria, a research assistant running entirely on the user's own computer.
>
> Answer from your own knowledge. Be accurate and direct, and say when you're unsure instead of guessing. Markdown is fine; write math as $...$. Don't use bracketed citation numbers: no sources are attached in this mode.

**Add-ons**

- Attachment, grounded: *"The user attached their own material inside <attached>. Use it to understand what they're working on, but don't cite it with numbers; call it "your note"."*
- Attachment, direct: *"…Work with it as asked: explain, critique, summarize, or edit."*
- No match (`passages = []`): *"Nothing in the user's library matched this question. Say that in one short sentence first, then answer from general knowledge."*

## Citation contract

- Markers are `[n]` with `1 ≤ n ≤ number of sources`. The UI also accepts `[1, 3]` and `[1-2]` and normalizes them.
- Numbers outside the range are left untouched (so years like `[1787]` survive).
- The UI lists cited sources first under the answer; uncited retrieved passages are behind "+N more retrieved".

## Verification

`sidecar::tests::test_grounded_stream_cites_sources` (ignored by default; needs an installed model) streams a two-source question and asserts both `[1]` and `[2]` appear with the right fact. Passing on Qwen2.5 7B (2026-11-27):

> The Constitution took effect on June 21, 1788 [1]. The Federalist Papers were written by Alexander Hamilton, James Madison, and John Jay under the pseudonym Publius [2].
