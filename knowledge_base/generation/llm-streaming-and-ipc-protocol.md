---
id: llm-streaming-and-ipc-protocol
title: "Real-Time LLM Token Streaming Architecture & Tauri IPC Channel Protocol"
aliases: ["LLM Streaming", "IPC Streaming Protocol", "Token Streaming"]
tags: [generation, streaming, tauri, sse, llama-server]
created: 2026-11-13
updated: 2026-11-27
status: stable
prerequisites:
  - "[[llama-server-supervisor]]"
  - "[[grounded-prompt-specification]]"
related_docs:
  - "[[tri-pane-notebooklm-ui]]"
  - "[[dual-path-hybrid-search]]"
  - "[[model-catalog]]"
affected_components:
  - "src-tauri/src/generation/mod.rs"
  - "src-tauri/src/lib.rs"
  - "src/services/tauri.ts"
  - "src/App.tsx"
  - "src/components/chat/ResearchChat.tsx"
summary: >-
  One Tauri command (`stream_chat`) streams typed JSON events (answer tokens, reasoning, errors) from
  the local model's OpenAI-compatible SSE endpoint to the UI. Covers SSE parsing, reasoning
  separation, cancellation, timeouts, and how the UI renumbers citations while streaming.
---

# LLM Streaming & IPC Protocol

```
React (App.send)                 Rust (stream_chat)                       llama-server
─────────────────                ───────────────────                      ─────────────
searchCorpus ──────────────────▶ hybrid search
streamChat({query, history,  ──▶ ensure_engine() → build_messages() ────▶ POST /v1/chat/completions
  passages|null, attachment,      GenerationOptions::for_mode()            stream: true
  think})                                                                   chat_template_kwargs …
Channel<string>.onmessage ◀───── {"t":"token"|"reasoning"|"error","v":…} ◀ SSE data: {...}
cancelGeneration() ────────────▶ GENERATION counter bump → stream dropped
```

## Command

`stream_chat(request: ChatRequest, on_event: Channel<String>) -> Result<(), String>` in `lib.rs`.

| Field | Meaning |
| :--- | :--- |
| `query` | The user's question |
| `history` | Prior turns `{role, content}` (current question excluded). Sanitized server-side: last 6 turns, alternating, starting with `user`. |
| `passages` | `null` → model-only answer. `[]` → grounded mode found nothing (prompt says so). Non-empty → grounded answer citing `[1]..[n]` in this order. |
| `referenced_note` | Optional attachment `{title, content}` (one or more notes/articles merged by the UI) |
| `think` | Enable thinking for models with `ReasoningMode::Toggle` |

The command always resolves `Ok(())`; failures (no model, HTTP error, timeout) are sent as an `error` event so the message bubble can show them with a "Try again" / "Open models" action.

The legacy commands `direct_chat`, `stream_direct_chat`, `synthesize_answer` and `stream_synthesize_answer` were removed.
So were the canned greeting/arithmetic interceptors and the "mock synthesis" fallback, which produced fake answers whenever the model was down.

## Event wire format

Each channel message is JSON: `{"t":"token","v":"…"}`, `{"t":"reasoning","v":"…"}` or `{"t":"error","v":"…"}` (`StreamEvent`, serde `tag="t", content="v"`). The TS client treats a non-JSON message as a token for robustness.

## SSE parsing (`LlamaClient::stream_chat`)

- Bytes are buffered and split on `\n` **at the byte level** before UTF-8 decoding, so multi-byte characters split across chunks are never corrupted (the old parser called `from_utf8_lossy` per chunk).
- `delta.reasoning_content` (llama-server with `--reasoning-format deepseek`) and `delta.reasoning` (Ollama) are emitted as `reasoning`.
- `delta.content` passes through `ThinkFilter`, which moves any inline `<think>…</think>` (tags may be split across chunks) into `reasoning`.
- The frontend's `splitThinking()` also handles a dangling `</think>` (R1 templates that open the block in the prompt).
- `"model"` is set on the request only for external runners (Ollama requires it; id from `/v1/models`).

## Timeouts & cancellation

- No total request timeout (long answers on large models can take minutes). Connect timeout 3 s; **idle timeout 300 s between chunks** (covers slow prompt processing on long contexts).
- `GENERATION: AtomicU64`. `stream_chat` takes a new id via `begin_generation()`; `cancel_generation()` bumps the counter. The loop checks the id each chunk and returns early; dropping the response closes the connection, which stops llama-server decoding.

## Frontend handling (`App.send`)

1. Grounded mode retrieves 6 passages. Short or pronoun-heavy follow-ups are expanded with the previous user question before retrieval ("what about its causes?").
2. `registerPassages()` gives each passage a notebook-wide citation number, **reusing the existing number for a passage already in the registry**, so a passage keeps one number across chat and notes.
3. Tokens are accumulated and rendered at most once per animation frame. `remapCitations(raw, map)` rewrites the model's local `[k]` to the registry number (also normalizes `[1, 3]` / `[1-2]`).
4. The final message stores `content`, `reasoning`, `sources`, `mode` (`grounded`/`direct`), `noMatches` and `error`, and the thread is saved.
5. Regenerate re-sends the last question without adding a new user message.
