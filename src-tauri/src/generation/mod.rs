//! OpenAI-compatible chat client for the local inference engine (llama-server, Ollama, LM Studio).
//! Streaming protocol: `knowledge_base/generation/llm-streaming-and-ipc-protocol.md`.

pub mod audit;
pub mod prompt;

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tokio::sync::watch;

use crate::models::ReasoningMode;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ChatTurnMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ReferencedNotePayload {
    pub title: String,
    pub content: String,
}

/// Answers in progress, by request id. Each chat has its own request, so stopping one never
/// touches another.
static REQUESTS: Mutex<Option<HashMap<String, watch::Sender<bool>>>> = Mutex::new(None);

/// The engine answers one question at a time; others wait here in order.
static TURN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);

/// Questions waiting for their turn. The answer check steps aside while there are any.
static WAITING: std::sync::LazyLock<watch::Sender<usize>> = std::sync::LazyLock::new(|| watch::channel(0).0);

/// Held by tests that take turns, which would otherwise wait for each other.
#[cfg(test)]
pub(crate) static TURN_TESTS: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Registered for as long as its answer is being written.
pub struct Request {
    id: String,
    cancelled: watch::Receiver<bool>,
}

impl Request {
    pub fn begin(id: &str) -> Self {
        let (tx, rx) = watch::channel(false);
        let mut g = REQUESTS.lock().unwrap_or_else(|p| p.into_inner());
        g.get_or_insert_with(HashMap::new).insert(id.to_string(), tx);
        Self { id: id.to_string(), cancelled: rx }
    }

    /// Resolves when the user presses Stop.
    pub async fn cancelled(&self) {
        let mut rx = self.cancelled.clone();
        if rx.wait_for(|c| *c).await.is_err() {
            std::future::pending::<()>().await;
        }
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        if let Some(m) = REQUESTS.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
            m.remove(&self.id);
        }
    }
}

pub fn cancel_generation(id: &str) {
    if let Some(tx) = REQUESTS.lock().unwrap_or_else(|p| p.into_inner()).as_ref().and_then(|m| m.get(id)) {
        let _ = tx.send(true);
    }
}

/// Wait for this request's turn, telling the UI if it isn't immediate.
pub async fn take_turn(sink: &dyn EventSink) -> Option<tokio::sync::SemaphorePermit<'static>> {
    if let Ok(p) = TURN.try_acquire() {
        return Some(p);
    }
    struct Waiting;
    impl Drop for Waiting {
        fn drop(&mut self) {
            WAITING.send_modify(|n| *n -= 1);
        }
    }
    WAITING.send_modify(|n| *n += 1);
    let _waiting = Waiting;
    let mut turn = std::pin::pin!(TURN.acquire());
    // An answer check lets go at once, which isn't worth mentioning.
    if let Ok(p) = tokio::time::timeout(Duration::from_millis(250), &mut turn).await {
        return p.ok();
    }
    sink.emit(StreamEvent::Status("queued".into()));
    turn.await.ok()
}

/// Events sent to the UI over the Tauri channel, serialized as `{"t": "...", "v": "..."}`.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "t", content = "v", rename_all = "snake_case")]
pub enum StreamEvent {
    Token(String),
    Reasoning(String),
    Error(String),
    /// What an answer without text yet is waiting for: "queued" | "loading" | "writing".
    Status(String),
    /// Name of the model writing this answer.
    Model(String),
    /// Discard what was streamed so far: the answer starts over (model switched, engine restarted).
    Restart(String),
    /// How the prompt fills the context window, and what was left out to make it fit.
    Context(prompt::ContextUse),
    /// Tokens the prompt and the answer really took, as counted by the model.
    Usage { prompt: u64, answer: u64 },
    /// The answer reached the length limit and ends here.
    Length(String),
}

/// Whether an error means the prompt didn't fit the model's context window.
pub fn is_context_overflow(err: &str) -> bool {
    let e = err.to_lowercase();
    e.contains("exceed_context_size") || (e.contains("context") && (e.contains("exceed") || e.contains("too long") || e.contains("larger than")))
}

/// Whether an error means the engine itself is broken, usually because the GPU ran out of memory.
/// It keeps running and looks healthy, but fails every question until it's restarted.
pub fn is_engine_broken(err: &str) -> bool {
    let e = err.to_lowercase();
    e.contains("compute error") || e.contains("error state") || e.contains("insufficient memory")
}

pub trait EventSink: Send + Sync {
    fn emit(&self, ev: StreamEvent);
}

impl EventSink for Channel<String> {
    fn emit(&self, ev: StreamEvent) {
        if let Ok(json) = serde_json::to_string(&ev) {
            let _ = self.send(json);
        }
    }
}

#[derive(Debug, Clone)]
pub struct GenerationOptions {
    pub max_tokens: u32,
    pub temperature: f32,
    pub top_p: f32,
    pub top_k: u32,
    pub presence_penalty: f32,
    pub think: bool,
    pub reasoning: ReasoningMode,
    /// gpt-oss style effort control ("low" | "medium" | "high").
    pub reasoning_effort: Option<&'static str>,
}

impl GenerationOptions {
    /// Sampling defaults follow the Qwen3.5/3.8 model cards (non-thinking vs thinking).
    pub fn for_mode(grounded: bool, think: bool, reasoning: ReasoningMode, family: &str) -> Self {
        let thinking = match reasoning {
            ReasoningMode::Always => true,
            ReasoningMode::Toggle => think,
            ReasoningMode::None => false,
        };
        let (temperature, top_p, presence_penalty) = if thinking {
            (if grounded { 0.6 } else { 0.8 }, 0.95, 0.0)
        } else if grounded {
            (0.3, 0.8, 1.0)
        } else {
            (0.7, 0.8, 1.0)
        };
        Self {
            max_tokens: if thinking { 6144 } else { 2048 },
            temperature,
            top_p,
            top_k: 20,
            presence_penalty,
            think: thinking,
            reasoning,
            reasoning_effort: if family == "OpenAI" { Some(if think { "high" } else { "low" }) } else { None },
        }
    }
}

/// Splits inline `<think>…</think>` blocks (emitted by runners that don't separate reasoning)
/// out of the content stream, handling tags that arrive split across chunks.
#[derive(Default)]
struct ThinkFilter {
    in_think: bool,
    pending: String,
}

impl ThinkFilter {
    fn push(&mut self, chunk: &str) -> Vec<StreamEvent> {
        self.pending.push_str(chunk);
        let mut out = Vec::new();
        loop {
            let tag = if self.in_think { "</think>" } else { "<think>" };
            if let Some(pos) = self.pending.find(tag) {
                let before: String = self.pending[..pos].to_string();
                self.emit_text(&before, &mut out);
                self.pending.drain(..pos + tag.len());
                self.in_think = !self.in_think;
                continue;
            }
            // Hold back a possible partial tag at the end of the buffer. Check the char boundary
            // before slicing: the buffer can end inside a multi-byte character (e.g. '–', 'ä').
            let keep = (1..tag.len())
                .rev()
                .find(|&n| {
                    let len = self.pending.len();
                    len >= n && self.pending.is_char_boundary(len - n) && tag.starts_with(&self.pending[len - n..])
                })
                .unwrap_or(0);
            let flush_to = self.pending.len() - keep;
            let text: String = self.pending[..flush_to].to_string();
            self.emit_text(&text, &mut out);
            self.pending.drain(..flush_to);
            break;
        }
        out
    }

    fn finish(&mut self) -> Vec<StreamEvent> {
        let rest = std::mem::take(&mut self.pending);
        let mut out = Vec::new();
        self.emit_text(&rest, &mut out);
        out
    }

    fn emit_text(&self, text: &str, out: &mut Vec<StreamEvent>) {
        if text.is_empty() {
            return;
        }
        out.push(if self.in_think { StreamEvent::Reasoning(text.into()) } else { StreamEvent::Token(text.into()) });
    }
}

#[derive(Clone)]
pub struct LlamaClient {
    base_url: String,
    http_client: reqwest::Client,
    /// Required by Ollama / LM Studio; llama-server ignores it.
    model: Option<String>,
    key: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModelsResponse {
    data: Vec<ModelEntry>,
}

#[derive(Debug, Deserialize)]
struct ModelEntry {
    id: String,
}

fn runs_here(model_id: &str) -> bool {
    let id = model_id.to_lowercase();
    !id.contains("cloud") && !id.contains("embed")
}

impl LlamaClient {
    pub fn new(port: u16) -> Self {
        let http_client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .no_proxy()
            .build()
            .unwrap_or_default();
        Self { base_url: format!("http://127.0.0.1:{}", port), http_client, model: None, key: None }
    }

    pub fn with_model(mut self, model: Option<String>) -> Self {
        self.model = model;
        self
    }

    pub fn with_key(mut self, key: Option<String>) -> Self {
        self.key = key;
        self
    }

    /// Cheap liveness probe across llama-server, OpenAI-compatible and Ollama endpoints.
    pub async fn check_health(&self) -> bool {
        for path in ["/health", "/v1/models", "/api/version"] {
            let url = format!("{}{}", self.base_url, path);
            if let Ok(res) = self.http_client.get(&url).timeout(Duration::from_millis(1200)).send().await {
                if res.status().is_success() {
                    return true;
                }
            }
        }
        false
    }

    /// First chat model listed by `/v1/models` (used for external runners). Ollama also lists models
    /// that run on its servers; those are skipped, because questions must stay on this Mac.
    pub async fn first_model_id(&self) -> Option<String> {
        let url = format!("{}/v1/models", self.base_url);
        let res = self.http_client.get(&url).timeout(Duration::from_millis(1500)).send().await.ok()?;
        let body: ModelsResponse = res.json().await.ok()?;
        body.data.into_iter().map(|m| m.id).find(|id| runs_here(id))
    }

    fn payload(&self, messages: &[ChatTurnMessage], opts: &GenerationOptions, stream: bool) -> serde_json::Value {
        let mut p = serde_json::json!({
            "messages": messages,
            "max_tokens": opts.max_tokens,
            "temperature": opts.temperature,
            "top_p": opts.top_p,
            "top_k": opts.top_k,
            "presence_penalty": opts.presence_penalty,
            "stream": stream,
        });
        if stream {
            p["stream_options"] = serde_json::json!({ "include_usage": true });
        }
        if let Some(m) = &self.model {
            p["model"] = serde_json::json!(m);
        }
        if opts.reasoning == ReasoningMode::Toggle {
            p["chat_template_kwargs"] = serde_json::json!({ "enable_thinking": opts.think });
        }
        if let Some(effort) = opts.reasoning_effort {
            p["reasoning_effort"] = serde_json::json!(effort);
        }
        p
    }

    /// Non-streaming completion. Returns the answer content with any inline reasoning removed.
    pub async fn chat(&self, messages: &[ChatTurnMessage], opts: &GenerationOptions) -> Result<String, String> {
        Ok(self.chat_whole(messages, opts).await?.0)
    }

    /// Like `chat`, and whether the answer ended by itself rather than at the length limit.
    pub async fn chat_whole(&self, messages: &[ChatTurnMessage], opts: &GenerationOptions) -> Result<(String, bool), String> {
        let body = self.complete(&self.payload(messages, opts, false)).await?;
        let whole = body.pointer("/choices/0/finish_reason").and_then(|v| v.as_str()) != Some("length");
        let text = body.pointer("/choices/0/message/content").and_then(|v| v.as_str()).unwrap_or("");
        let mut filter = ThinkFilter::default();
        let mut answer = String::new();
        for ev in filter.push(text).into_iter().chain(filter.finish()) {
            if let StreamEvent::Token(t) = ev {
                answer.push_str(&t);
            }
        }
        Ok((answer.trim().to_string(), whole))
    }

    /// How sure the model is that its one-word answer is "yes", from 0 to 1.
    pub async fn yes_probability(&self, messages: &[ChatTurnMessage], opts: &GenerationOptions) -> Result<f64, String> {
        let mut payload = self.payload(messages, opts, false);
        payload["logprobs"] = serde_json::json!(true);
        payload["top_logprobs"] = serde_json::json!(10);
        audit::yes_share(&self.complete(&payload).await?).ok_or_else(|| "The model didn't answer yes or no.".into())
    }

    async fn complete(&self, payload: &serde_json::Value) -> Result<serde_json::Value, String> {
        let url = format!("{}/v1/chat/completions", self.base_url);
        let res = self
            .http_client
            .post(&url)
            .bearer_auth(self.key.as_deref().unwrap_or("local"))
            .timeout(Duration::from_secs(600))
            .json(payload)
            .send()
            .await
            .map_err(|e| format!("Could not reach the local model: {}", e))?;
        let status = res.status();
        let body: serde_json::Value = res.json().await.map_err(|e| format!("Bad response from model: {}", e))?;
        if !status.is_success() {
            return Err(format!("Model returned {}: {}", status, body));
        }
        Ok(body)
    }

    /// Stream a completion to `sink`. Returns the final answer text (reasoning excluded).
    /// To stop early, drop the future: that closes the connection and llama-server stops decoding.
    pub async fn stream_chat(
        &self,
        messages: &[ChatTurnMessage],
        opts: &GenerationOptions,
        sink: &dyn EventSink,
    ) -> Result<String, String> {
        let url = format!("{}/v1/chat/completions", self.base_url);
        let response = self
            .http_client
            .post(&url)
            .bearer_auth(self.key.as_deref().unwrap_or("local"))
            .json(&self.payload(messages, opts, true))
            .send()
            .await
            .map_err(|e| format!("Could not reach the local model: {}", e))?;

        if !response.status().is_success() {
            let status = response.status();
            let body = response.text().await.unwrap_or_default();
            return Err(format!("Model returned {}: {}", status, body.chars().take(400).collect::<String>()));
        }

        let mut stream = response.bytes_stream();
        let mut buffer: Vec<u8> = Vec::new();
        let mut answer = String::new();
        let mut filter = ThinkFilter::default();
        let mut finished = false;
        let emit = |ev: StreamEvent, answer: &mut String| {
            if let StreamEvent::Token(t) = &ev {
                answer.push_str(t);
            }
            sink.emit(ev);
        };

        loop {
            // Prompt processing on a long context can take a while before the first token.
            let next = tokio::time::timeout(Duration::from_secs(300), stream.next())
                .await
                .map_err(|_| "The model stopped responding (5 min without output).".to_string())?;
            let Some(chunk) = next else { break };
            let bytes = chunk.map_err(|e| format!("Stream interrupted: {}", e))?;
            buffer.extend_from_slice(&bytes);

            // Split on newlines at the byte level so multi-byte characters are never cut.
            while let Some(pos) = buffer.iter().position(|&b| b == b'\n') {
                let line_bytes: Vec<u8> = buffer.drain(..=pos).collect();
                let line = String::from_utf8_lossy(&line_bytes);
                let Some(data) = line.trim().strip_prefix("data:") else { continue };
                let data = data.trim();
                if data == "[DONE]" {
                    for ev in filter.finish() {
                        emit(ev, &mut answer);
                    }
                    return Ok(answer);
                }
                let Ok(val) = serde_json::from_str::<serde_json::Value>(data) else { continue };
                if let Some(err) = val.get("error") {
                    return Err(format!("Model error: {}", err));
                }
                if let Some(u) = val.get("usage").filter(|u| u.is_object()) {
                    let count = |k: &str| u.get(k).and_then(|v| v.as_u64());
                    if let (Some(prompt), Some(answer)) = (count("prompt_tokens"), count("completion_tokens")) {
                        sink.emit(StreamEvent::Usage { prompt, answer });
                    }
                }
                if let Some(reason) = val.pointer("/choices/0/finish_reason").filter(|r| !r.is_null()) {
                    finished = true;
                    if reason == "length" {
                        sink.emit(StreamEvent::Length(String::new()));
                    }
                }
                let delta = val.pointer("/choices/0/delta");
                // llama-server uses `reasoning_content`; Ollama's compat layer uses `reasoning`.
                for key in ["reasoning_content", "reasoning"] {
                    if let Some(r) = delta.and_then(|d| d.get(key)).and_then(|v| v.as_str()) {
                        if !r.is_empty() {
                            emit(StreamEvent::Reasoning(r.into()), &mut answer);
                        }
                    }
                }
                if let Some(c) = delta.and_then(|d| d.get("content")).and_then(|v| v.as_str()) {
                    for ev in filter.push(c) {
                        emit(ev, &mut answer);
                    }
                }
            }
        }
        for ev in filter.finish() {
            emit(ev, &mut answer);
        }
        if !finished {
            return Err("The model stopped before finishing the answer.".into());
        }
        Ok(answer)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(chunks: &[&str]) -> (String, String) {
        let mut f = ThinkFilter::default();
        let (mut tok, mut reas) = (String::new(), String::new());
        for c in chunks {
            for ev in f.push(c) {
                match ev {
                    StreamEvent::Token(t) => tok.push_str(&t),
                    StreamEvent::Reasoning(r) => reas.push_str(&r),
                    _ => {}
                }
            }
        }
        for ev in f.finish() {
            if let StreamEvent::Token(t) = ev {
                tok.push_str(&t)
            }
        }
        (tok, reas)
    }

    #[test]
    fn think_filter_handles_split_tags() {
        let (tok, reas) = run(&["<thi", "nk>plan", " it</th", "ink>Answer [1]."]);
        assert_eq!(reas, "plan it");
        assert_eq!(tok, "Answer [1].");
    }

    #[test]
    fn think_filter_survives_chunks_ending_in_multibyte_chars() {
        // Regression: a chunk ending in '–' (3 bytes) or 'ä' (2 bytes) used to panic while
        // checking for a partial tag, killing the stream mid-answer.
        let (tok, _) = run(&["1500", "–", "1504 Gä", "rten 😀", " done"]);
        assert_eq!(tok, "1500–1504 Gärten 😀 done");
        let (tok, reas) = run(&["x–<th", "ink>ä–</think>ö"]);
        assert_eq!(reas, "ä–");
        assert_eq!(tok, "x–\u{f6}");
    }

    #[test]
    fn think_filter_passes_plain_text_and_lone_angle_brackets() {
        let (tok, reas) = run(&["a < b and ", "c <", " d"]);
        assert_eq!(tok, "a < b and c < d");
        assert!(reas.is_empty());
    }

    #[test]
    fn a_broken_engine_is_told_apart_from_a_bad_request() {
        assert!(is_engine_broken(r#"Model error: {"code":500,"message":"Compute error.","type":"server_error"}"#));
        assert!(!is_engine_broken("Model returned 400: the request exceeds the available context size"));
        assert!(!is_engine_broken("Stream interrupted: connection reset"));
    }

    #[test]
    fn cloud_models_are_never_used() {
        assert!(runs_here("qwen3:8b"));
        assert!(!runs_here("gpt-oss:120b-cloud") && !runs_here("glm-5:cloud") && !runs_here("nomic-embed-text"));
    }

    #[test]
    fn stream_event_wire_format() {
        let json = serde_json::to_string(&StreamEvent::Token("hi".into())).unwrap();
        assert_eq!(json, r#"{"t":"token","v":"hi"}"#);
        let json = serde_json::to_string(&StreamEvent::Reasoning("x".into())).unwrap();
        assert_eq!(json, r#"{"t":"reasoning","v":"x"}"#);
        let json = serde_json::to_string(&StreamEvent::Usage { prompt: 9, answer: 2 }).unwrap();
        assert_eq!(json, r#"{"t":"usage","v":{"prompt":9,"answer":2}}"#);
        let json = serde_json::to_string(&StreamEvent::Context(prompt::ContextUse { messages_left_out: 4, ..Default::default() })).unwrap();
        assert!(json.starts_with(r#"{"t":"context","v":{"window":0,"#) && json.contains(r#""messagesLeftOut":4"#));
    }

    #[tokio::test]
    async fn stopping_one_chat_leaves_the_others_running() {
        let (a, b) = (Request::begin("t-a"), Request::begin("t-b"));
        cancel_generation("t-a");
        tokio::time::timeout(Duration::from_secs(1), a.cancelled()).await.expect("a was stopped");
        assert!(tokio::time::timeout(Duration::from_millis(50), b.cancelled()).await.is_err());
        drop(a);
        cancel_generation("t-a"); // unknown ids are ignored
    }

    #[test]
    fn options_respect_reasoning_mode() {
        let o = GenerationOptions::for_mode(true, false, ReasoningMode::Toggle, "Qwen");
        assert!(!o.think);
        let o = GenerationOptions::for_mode(true, false, ReasoningMode::Always, "DeepSeek");
        assert!(o.think, "always-thinking models can't be switched off");
        let o = GenerationOptions::for_mode(false, true, ReasoningMode::None, "Granite");
        assert!(!o.think);
        let o = GenerationOptions::for_mode(false, false, ReasoningMode::Always, "OpenAI");
        assert_eq!(o.reasoning_effort, Some("low"));
    }
}
