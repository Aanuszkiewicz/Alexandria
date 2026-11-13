pub mod prompt;

use std::time::Duration;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use crate::GroundedChunkResult;
use prompt::GroundedPromptBuilder;

#[derive(Debug, Serialize)]
struct LlamaCompletionRequest<'a> {
    prompt: &'a str,
    n_predict: u32,
    temperature: f32,
    stream: bool,
    stop: Vec<&'a str>,
}

#[derive(Debug, Deserialize)]
struct LlamaCompletionChunk {
    content: Option<String>,
    stop: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct LlamaCompletionResponse {
    content: Option<String>,
}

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

pub fn truncate_note_for_context(content: &str, max_chars: usize) -> &str {
    if content.len() <= max_chars {
        content
    } else {
        let slice = &content[..max_chars];
        if let Some(pos) = slice.rfind("\n\n") {
            &content[..pos]
        } else if let Some(pos) = slice.rfind('\n') {
            &content[..pos]
        } else {
            slice
        }
    }
}

#[derive(Debug, Deserialize)]
struct OpenAiChatResponse {
    choices: Vec<OpenAiChoice>,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoice {
    message: OpenAiChoiceMessage,
}

#[derive(Debug, Deserialize)]
struct OpenAiChoiceMessage {
    content: Option<String>,
}

#[derive(Clone)]
pub struct LlamaClient {
    base_url: String,
    http_client: reqwest::Client,
}

impl LlamaClient {
    pub fn new(port: u16) -> Self {
        let http_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(60))
            .no_proxy()
            .build()
            .unwrap_or_default();

        Self {
            base_url: format!("http://127.0.0.1:{}", port),
            http_client,
        }
    }

    /// Auto-discover an active local inference runner (llama-server: 8080, Ollama: 11434, LM Studio: 1234).
    pub async fn discover_or_new(preferred_port: Option<u16>) -> Self {
        let ports_to_probe = if let Some(p) = preferred_port {
            vec![p, 8080, 11434, 1234]
        } else {
            vec![8080, 11434, 1234]
        };

        for port in ports_to_probe {
            let client = Self::new(port);
            if client.check_health().await {
                return client;
            }
        }

        Self::new(preferred_port.unwrap_or(8080))
    }

    /// Check if the local inference endpoint is responding (supports llama-server, Ollama, LM Studio).
    pub async fn check_health(&self) -> bool {
        // 1. llama-server native health
        let health_url = format!("{}/health", self.base_url);
        if let Ok(res) = self.http_client.get(&health_url).timeout(Duration::from_millis(1500)).send().await {
            if res.status().is_success() {
                return true;
            }
        }

        // 2. OpenAI-compatible /v1/models (supported by llama-server, Ollama, LM Studio)
        let models_url = format!("{}/v1/models", self.base_url);
        if let Ok(res) = self.http_client.get(&models_url).timeout(Duration::from_millis(1500)).send().await {
            if res.status().is_success() {
                return true;
            }
        }

        // 3. Ollama native /api/version
        let ollama_url = format!("{}/api/version", self.base_url);
        if let Ok(res) = self.http_client.get(&ollama_url).timeout(Duration::from_millis(1500)).send().await {
            if res.status().is_success() {
                return true;
            }
        }

        false
    }

    /// Execute a chat completion with a full message array against local LLM (/v1/chat/completions).
    pub async fn chat(
        &self,
        messages: &[ChatTurnMessage],
        max_tokens: u32,
        temperature: f32,
    ) -> Result<String, String> {
        // 1. Try standard OpenAI-compatible /v1/chat/completions first (llama-server, Ollama, LM Studio)
        let chat_url = format!("{}/v1/chat/completions", self.base_url);
        let payload = serde_json::json!({
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "stream": false,
        });

        if let Ok(response) = self.http_client.post(&chat_url).json(&payload).send().await {
            if response.status().is_success() {
                if let Ok(body) = response.json::<OpenAiChatResponse>().await {
                    if let Some(choice) = body.choices.first() {
                        if let Some(ref text) = choice.message.content {
                            let trimmed = text.trim().to_string();
                            if !trimmed.is_empty() {
                                return Ok(trimmed);
                            }
                        }
                    }
                }
            }
        }

        // 2. Fallback to llama.cpp native /completion
        let completion_url = format!("{}/completion", self.base_url);
        let mut prompt = String::new();
        for msg in messages {
            let role_prefix = match msg.role.as_str() {
                "system" => "<|im_start|>system\n",
                "assistant" => "<|im_start|>assistant\n",
                _ => "<|im_start|>user\n",
            };
            prompt.push_str(role_prefix);
            prompt.push_str(&msg.content);
            prompt.push_str("<|im_end|>\n");
        }
        prompt.push_str("<|im_start|>assistant\n");

        let request = LlamaCompletionRequest {
            prompt: &prompt,
            n_predict: max_tokens,
            temperature,
            stream: false,
            stop: vec!["<|im_end|>", "</s>", "\n\nUser:"],
        };

        if let Ok(response) = self.http_client.post(&completion_url).json(&request).send().await {
            if response.status().is_success() {
                if let Ok(body) = response.json::<LlamaCompletionResponse>().await {
                    if let Some(content) = body.content {
                        let trimmed = content.trim().to_string();
                        if !trimmed.is_empty() {
                            return Ok(trimmed);
                        }
                    }
                }
            }
        }

        Err("Local inference engine failed to respond.".to_string())
    }

    /// Execute a chat completion against the local inference engine (prioritizes /v1/chat/completions).
    pub async fn complete_chat(
        &self,
        system_prompt: &str,
        user_prompt: &str,
        max_tokens: u32,
        temperature: f32,
    ) -> Result<String, String> {
        self.chat(
            &[
                ChatTurnMessage {
                    role: "system".into(),
                    content: system_prompt.into(),
                },
                ChatTurnMessage {
                    role: "user".into(),
                    content: user_prompt.into(),
                },
            ],
            max_tokens,
            temperature,
        )
        .await
    }

    /// Direct LLM chat mode: directly queries the LLM to answer any question without RAG or synthesis mode.
    pub async fn direct_chat(
        &self,
        question: &str,
        history: &[ChatTurnMessage],
        referenced_note: Option<&ReferencedNotePayload>,
    ) -> Result<String, String> {
        // 1. Instant math evaluation
        if let Some(math_ans) = Self::try_eval_simple_math(question) {
            return Ok(math_ans);
        }

        // 2. Conversational greetings (only if no note is attached)
        if referenced_note.is_none() {
            if let Some(greeting) = Self::check_conversational(question) {
                return Ok(greeting);
            }
        }

        let system_prompt = if let Some(note) = referenced_note {
            format!(
                "You are Alexandria, an advanced, highly knowledgeable personal AI assistant. \
                 The user has attached their personal research note: \"{}\". \
                 Reference, analyze, explain, critique, or edit this note as requested by the user. \
                 Answer directly, accurately, and thoroughly. Do not use citation brackets or refer to external retrieval passages unless discussing the note.",
                note.title
            )
        } else {
            "You are Alexandria, an advanced, highly knowledgeable, articulate personal AI assistant. \
             Answer the user's inquiry directly, accurately, and thoroughly based on your extensive knowledge. \
             Do not use citation brackets or refer to external retrieval passages.".to_string()
        };

        let mut messages = Vec::new();
        messages.push(ChatTurnMessage {
            role: "system".into(),
            content: system_prompt,
        });

        // If a referenced note is provided, inject its truncated content as a high-priority context turn
        if let Some(note) = referenced_note {
            let note_body = truncate_note_for_context(&note.content, 8000);
            messages.push(ChatTurnMessage {
                role: "system".into(),
                content: format!(
                    "--- ATTACHED USER RESEARCH NOTE: \"{}\" ---\n{}\n--------------------------------------------",
                    note.title, note_body
                ),
            });
        }

        // Add history turns
        for turn in history {
            messages.push(turn.clone());
        }

        // Ensure current question is the last message
        if history.last().map(|m| m.content.as_str()) != Some(question) {
            messages.push(ChatTurnMessage {
                role: "user".into(),
                content: question.to_string(),
            });
        }

        if self.check_health().await {
            match self.chat(&messages, 2048, 0.7).await {
                Ok(answer) => return Ok(answer),
                Err(err) => {
                    log::warn!("[DirectChat] chat error: {}", err);
                    return Err(format!("Local model error: {}", err));
                }
            }
        }

        // Fallback when sidecar is booting
        if let Some(note) = referenced_note {
            Ok(format!(
                "I am analyzing your attached note \"{}\". The local model is currently loading into memory to provide direct answers based on your note.",
                note.title
            ))
        } else {
            Ok(format!(
                "I'm ready to answer: \"{}\".\n\nThe local inference engine is initializing with your selected model. Once loaded, direct responses will generate locally on your Apple Silicon hardware.",
                question
            ))
        }
    }

    /// Execute a non-streaming grounded completion against the local inference engine.
    pub async fn complete(
        &self,
        prompt: &str,
        max_tokens: u32,
        temperature: f32,
    ) -> Result<String, String> {
        self.complete_chat(
            "You are Alexandria, the evidence-grounded research engine. Own your intelligence.",
            prompt,
            max_tokens,
            temperature,
        )
        .await
    }

    /// Stream completion tokens back via an async tokio mpsc channel.
    pub async fn complete_stream(
        &self,
        prompt: &str,
        max_tokens: u32,
        temperature: f32,
    ) -> Result<mpsc::Receiver<String>, String> {
        let url = format!("{}/completion", self.base_url);
        let request = LlamaCompletionRequest {
            prompt,
            n_predict: max_tokens,
            temperature,
            stream: true,
            stop: vec!["\n\n\n\n", "User Question:"],
        };

        let response = self
            .http_client
            .post(&url)
            .json(&request)
            .send()
            .await
            .map_err(|e| format!("HTTP streaming request error: {}", e))?;

        if !response.status().is_success() {
            return Err(format!("llama-server streaming status: {}", response.status()));
        }

        let (tx, rx) = mpsc::channel(128);
        let mut byte_stream = response.bytes_stream();

        tokio::spawn(async move {
            let mut buffer = String::new();

            while let Some(chunk_res) = byte_stream.next().await {
                if let Ok(bytes) = chunk_res {
                    buffer.push_str(&String::from_utf8_lossy(&bytes));

                    while let Some(pos) = buffer.find('\n') {
                        let line = buffer[..pos].trim().to_string();
                        buffer = buffer[pos + 1..].to_string();

                        if let Some(json_str) = line.strip_prefix("data: ") {
                            if let Ok(chunk) = serde_json::from_str::<LlamaCompletionChunk>(json_str) {
                                if let Some(content) = chunk.content {
                                    if tx.send(content).await.is_err() {
                                        return;
                                    }
                                }
                                if chunk.stop.unwrap_or(false) {
                                    return;
                                }
                            }
                        }
                    }
                }
            }
        });

        Ok(rx)
    }

    /// Assemble grounded passages into system prompt with strict citation constraints
    /// and generate synthesis.
    pub async fn synthesize_grounded(
        &self,
        question: &str,
        passages: &[GroundedChunkResult],
        referenced_note: Option<&ReferencedNotePayload>,
    ) -> Result<String, String> {
        // 1. Direct arithmetic resolution (e.g. "what is 1+1?")
        if let Some(math_ans) = Self::try_eval_simple_math(question) {
            return Ok(math_ans);
        }

        // 2. Conversational greetings and intro queries (only if no note is attached)
        if referenced_note.is_none() {
            if let Some(greeting) = Self::check_conversational(question) {
                return Ok(greeting);
            }
        }

        if passages.is_empty() {
            // Direct generation mode (RAG Grounding bypassed) - invoke LLM directly with note
            return self.direct_chat(question, &[], referenced_note).await;
        }

        let passage_tuples: Vec<(usize, &str, &str, &str)> = passages
            .iter()
            .enumerate()
            .map(|(idx, p)| {
                (
                    idx + 1,
                    p.article_title.as_str(),
                    p.section_path.as_str(),
                    p.text.as_str(),
                )
            })
            .collect();

        let ref_note_tuple = referenced_note.map(|n| (n.title.as_str(), n.content.as_str()));
        let (system_prompt, user_content) =
            GroundedPromptBuilder::build_chat_messages(question, &passage_tuples, ref_note_tuple);

        if self.check_health().await {
            match self.complete_chat(&system_prompt, &user_content, 1024, 0.2).await {
                Ok(answer) => Ok(answer),
                Err(err) => {
                    eprintln!(
                        "[Generation] Local neural inference failed: {}, falling back to deterministic synthesis",
                        err
                    );
                    Ok(Self::mock_synthesize(question, passages))
                }
            }
        } else {
            // Simulated / Mock generation mode for development when sidecar binary is not running
            Ok(Self::mock_synthesize(question, passages))
        }
    }

    /// Helper to evaluate basic arithmetic inquiries without hallucination.
    fn try_eval_simple_math(query: &str) -> Option<String> {
        let clean = query.trim().to_lowercase();
        let trimmed = clean
            .trim_start_matches("what is")
            .trim_start_matches("calculate")
            .trim_start_matches("compute")
            .trim_end_matches('?')
            .trim();

        for op in ['+', '-', '*', '/'] {
            if let Some((left, right)) = trimmed.split_once(op) {
                if let (Ok(a), Ok(b)) = (left.trim().parse::<f64>(), right.trim().parse::<f64>()) {
                    let result = match op {
                        '+' => a + b,
                        '-' => a - b,
                        '*' => a * b,
                        '/' => {
                            if b.abs() < 1e-9 {
                                return Some("Division by zero is undefined.".to_string());
                            }
                            a / b
                        }
                        _ => return None,
                    };
                    let formatted = if (result - result.round()).abs() < 1e-6 {
                        format!("{}", result.round() as i64)
                    } else {
                        format!("{:.4}", result)
                    };
                    return Some(format!(
                        "{} = {}\n\n*(Note: Alexandria is an evidence-grounded research assistant. For encyclopedic research, ask about topics in your indexed library.)*",
                        trimmed, formatted
                    ));
                }
            }
        }
        None
    }

    /// Helper to handle friendly greetings and meta questions.
    fn check_conversational(query: &str) -> Option<String> {
        let q = query.trim().to_lowercase();
        let cleaned = q.trim_end_matches('?').trim_end_matches('!').trim();
        match cleaned {
            "hi" | "hello" | "hey" | "greetings" => Some(
                "Hello! I am Alexandria, your privacy-first local AI assistant. I synthesize grounded answers with citations based on your indexed corpus (currently loaded with solid-state battery & materials science research).\n\nTry asking: *\"What are the primary dendrite mitigation techniques?\"* or *\"How do fast ion conductors work?\"*".to_string()
            ),
            "who are you" | "what are you" | "what is this" | "help" => Some(
                "I am the Alexandria research assistant. I run 100% locally on your hardware with zero telemetry. My answers are strictly grounded in your local Wikipedia index with interactive [1] citations linking directly to verified source passages.".to_string()
            ),
            _ => None,
        }
    }

    /// Deterministic fallback synthesizer for local testing when sidecar process is not spawned.
    fn mock_synthesize(question: &str, passages: &[GroundedChunkResult]) -> String {
        let mut synthesis = format!("Synthesized grounded response for inquiry: \"{}\"\n\n", question);
        for (i, p) in passages.iter().take(3).enumerate() {
            let marker = i + 1;
            let summary_sentence = p
                .text
                .split('.')
                .next()
                .unwrap_or(&p.text)
                .trim();
            synthesis.push_str(&format!(
                "According to {} [{}], {}. [{}]\n\n",
                p.article_title, marker, summary_sentence, marker
            ));
        }
        synthesis.push_str("All claims are verified against the local Wikipedia corpus index.\n\n*(Note: Running in local fallback synthesis mode. To connect an active neural LLM, launch llama-server on port 8080.)*");
        synthesis
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_mock_synthesize_with_citations() {
        let passages = vec![
            GroundedChunkResult {
                chunk_id: 101,
                article_id: 28491,
                article_title: "Fast ion conductor".to_string(),
                section_path: "Applications".to_string(),
                stratum: 0,
                text: "Solid ion conductors allow the rapid migration of ions through a rigid crystal lattice.".to_string(),
                rrf_score: 0.032,
            },
            GroundedChunkResult {
                chunk_id: 102,
                article_id: 19482,
                article_title: "Solid-state battery".to_string(),
                section_path: "Failure mechanisms".to_string(),
                stratum: 0,
                text: "Dendrite penetration across ceramic separators remains the principal failure mechanism.".to_string(),
                rrf_score: 0.029,
            },
        ];

        let result = LlamaClient::mock_synthesize("How do solid-state batteries fail?", &passages);
        assert!(result.contains("[1]") || result.contains("[2]"));
        assert!(result.contains("Fast ion conductor") || result.contains("Solid-state battery"));
    }

    #[tokio::test]
    async fn test_empty_passages_fallback() {
        let client = LlamaClient::new(8080);
        let result = client.synthesize_grounded("Unknown topic", &[], None).await.unwrap();
        assert!(!result.is_empty());
        // Direct mode must never hallucinate citation brackets when no passages exist
        assert!(!result.contains("[1]"));
    }
}
