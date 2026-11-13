---
id: grounded-prompt-specification
title: "Grounded System Prompt & Citation Attribution Specification"
aliases: ["Grounding Prompt", "Citation Spec", "Prompt Specification"]
tags: [generation, prompts, citations, grounding, llm]
created: 2026-11-06
updated: 2026-11-08
status: stable
prerequisites:
  - "[[reranking-and-context-selection]]"
related_docs:
  - "[[llama-server-supervisor]]"
  - "[[tiptap-editor-and-citation-chips]]"
affected_components:
  - "src-tauri/src/generation/prompt.rs"
summary: >-
  System prompt template, ChatML role structure, strict citation attribution syntax rules, and context
  assembly schema for LLM generation without hallucination.
---

# Grounded System Prompt & Citation Specification

To eliminate hallucinations and guarantee evidence-traceable synthesis, the generator model operates under a strict grounding contract formatted for ChatML / OpenAI-compatible `/v1/chat/completions`.

## Structured Chat Prompt Template

### System Message
```markdown
You are the grounded research engine within Alexandria. Synthesize a comprehensive, clear, and informative answer to the user's question by drawing upon the provided context passages.

Grounding and citation directives:
1. Every factual assertion, technical detail, mechanism, or claim MUST be immediately followed by an exact citation marker matching the source index, e.g. [1] or [1][2].
2. Synthesize all relevant information from the provided context passages to answer the user thoroughly.
3. If the provided context passages do not contain information related to the question at all, state: "The local Wikipedia index does not contain verified records for [topic]."
4. Retain all technical distinctions, exact chemical formulas, material names, and specifications as stated in the sources.
5. If a "Referenced User Note" is provided, ground your answer primarily in the user note while using the context passages to expand, substantiate, or verify the note's topics.
```

### User Message
```markdown
Referenced User Note:
[Note: {note_title}]
{truncated_note_content}

Context Passages:
[1] Title: {article_title_1} | Section: {section_path_1}
{chunk_text_1}

[2] Title: {article_title_2} | Section: {section_path_2}
{chunk_text_2}

[3] Title: {article_title_3} | Section: {section_path_3}
{chunk_text_3}

User Question: {user_question}
```

### User Note Context Truncation Envelope
To ensure user notes do not exceed the local 4,096-token inference budget, note content attached via drag-and-drop or active note targeting is deterministically truncated at **8,000 characters** (~2,000 tokens) along the nearest newline boundary (`truncate_note_for_context`). This guarantees headroom for 5 retrieval passages, conversation history, and generation output.

## Citation Syntax & Interaction Rules

1. **Inline Marker Format:** Must use square bracket integer notation: `[1]`, `[2]`, `[1][3]`. No space between adjacent markers.
2. **UI Interactivity:** In the UI, these strings are rendered as interactive citation chips (see [[tiptap-editor-and-citation-chips]]).
3. **No External Hallucinations:** Any entity or date not supported by the passages triggers the fallback phrase:
   > *"The local Wikipedia index does not contain verified records for [specific detail]."*
4. **Context Injection Safety:** Context text is cleansed of control characters and formatted strictly with markdown-compatible delimiters to prevent prompt injection.
