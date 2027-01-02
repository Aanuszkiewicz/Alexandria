//! The second pass over an answer: does a cited passage say what the sentence says, and if not,
//! can the sentence be corrected from it? Prompts and limits come from measurements:
//! `knowledge_base/research/answer-audit-experiment/README.md`. Change them only with new ones.

use super::{ChatTurnMessage, GenerationOptions, LlamaClient, TURN};
use crate::models::{self, ReasoningMode};
use crate::sidecar;
use serde::Deserialize;
use std::future::Future;

/// Below this, a sentence isn't supported and goes to the fixer.
const SUPPORTED: f64 = 0.5;
/// What a corrected sentence must reach. Blocks fixes that swap one mistake for another.
const FIX_SUPPORTED: f64 = 0.8;
/// A fix longer than this, in words, is a rewrite.
const FIX_GROWTH: f64 = 1.5;
/// The only model measured so far.
const MODELS: &[&str] = &["qwen3.5-9b"];

const CHECK: &str = "You check whether a claim is supported by source text. Use only the source text, not what you know. Every detail must be supported: names, numbers, dates, causes and comparisons. Answer with one word: Yes if the sources support all of the claim, No if any detail is missing from them or contradicts them.";
const FIX: &str = "You correct a sentence so that the source text supports all of it. Use only the source text, not what you know. Change as few words as possible: replace a wrong name, number, date or relation with the one in the sources, or remove a detail the sources do not mention. Keep everything else, including formatting, word for word. If it is already supported, repeat it unchanged. If nothing in it can be supported, write only: CANNOT FIX. Write only the sentence, with no explanation.";

#[derive(Debug, Deserialize)]
pub struct AuditRequest {
    /// Pass it to `cancel_generation` to stop.
    pub id: String,
    pub claim: String,
    pub sources: Vec<AuditSource>,
}

#[derive(Debug, Deserialize)]
pub struct AuditSource {
    pub title: String,
    pub section: String,
    pub text: String,
}

/// Why a pass can't go on. The UI matches on these words.
pub const UNSUPPORTED: &str = "unsupported";
pub const NOT_READY: &str = "not_ready";

/// The engine, if it's running a model that can check answers. Never loads one just for that.
async fn engine() -> Result<sidecar::EngineHandle, String> {
    // Without a model of our own, the engine is someone else's (Ollama, LM Studio).
    if !models::resolve_active_model().is_some_and(|m| MODELS.contains(&m.id.as_str())) {
        return Err(UNSUPPORTED.into());
    }
    if sidecar::engine_status().state != "ready" {
        return Err(NOT_READY.into());
    }
    // On its own task: stepping aside for a question must not abort it.
    tokio::spawn(sidecar::ensure_engine()).await.map_err(|e| e.to_string())?
}

/// Ask the engine something between questions. Finds the engine only once it's our turn: the
/// question before us may have restarted it elsewhere.
async fn ask<T, F: Future<Output = Result<T, String>>>(call: impl Fn(LlamaClient) -> F) -> Result<T, String> {
    between_questions(|| async {
        let e = engine().await?;
        match call(e.client()).await {
            // The user switched models meanwhile.
            Err(_) if e.is_stale() => call(engine().await?.client()).await,
            out => out,
        }
    })
    .await
}

fn messages(system: &str, label: &str, r: &AuditRequest, text: &str) -> Vec<ChatTurnMessage> {
    let sources: Vec<String> = r.sources.iter().map(|s| format!("{} — {}\n{}", s.title, s.section, s.text)).collect();
    vec![
        ChatTurnMessage { role: "system".into(), content: system.into() },
        ChatTurnMessage { role: "user".into(), content: format!("Sources:\n{}\n\n{}: {}", sources.join("\n\n"), label, text) },
    ]
}

fn options(max_tokens: u32) -> GenerationOptions {
    GenerationOptions {
        max_tokens,
        temperature: 0.0,
        top_p: 1.0,
        top_k: 20,
        presence_penalty: 0.0,
        think: false,
        reasoning: ReasoningMode::Toggle,
        reasoning_effort: None,
    }
}

/// Do a short piece of work between questions. A question that arrives meanwhile goes first: the
/// work is dropped, which stops the engine, and starts over once the question is answered.
async fn between_questions<T, F: Future<Output = T>>(work: impl Fn() -> F) -> T {
    let mut waiting = super::WAITING.subscribe();
    loop {
        let _turn = TURN.acquire().await;
        tokio::select! {
            biased;
            _ = waiting.wait_for(|n| *n > 0) => {}
            out = work() => return out,
        }
    }
}

async fn support(r: &AuditRequest, text: &str) -> Result<f64, String> {
    let (prompt, opts) = (&messages(CHECK, "Claim", r, text), &options(1));
    ask(|client| async move { client.yes_probability(prompt, opts).await }).await
}

/// Whether the sources support the claim.
pub async fn check(r: &AuditRequest) -> Result<bool, String> {
    Ok(support(r, &r.claim).await? >= SUPPORTED)
}

/// The claim corrected from its sources, or `None` if no correction holds up.
pub async fn fix(r: &AuditRequest) -> Result<Option<String>, String> {
    // Room for any fix that `FIX_GROWTH` allows. One that still hits the limit is incomplete.
    let (prompt, opts) = (&messages(FIX, "Sentence", r, &r.claim), &options((r.claim.len() as u32).max(250)));
    let (text, whole) = ask(|client| async move { client.chat_whole(prompt, opts).await }).await?;
    let Some(text) = usable(&r.claim, &text).filter(|_| whole) else { return Ok(None) };
    Ok((support(r, &text).await? >= FIX_SUPPORTED).then_some(text))
}

/// Words that point back at an earlier sentence.
const POINTERS: &[&str] = &["it", "its", "this", "that", "these", "those", "they", "their", "he", "his", "she", "her", "such"];

/// Whether the reply opens by pointing at something the claim named itself. That happens when a
/// source sentence is copied whole, and in the answer "it" would mean something else.
fn lost_its_subject(claim: &str, reply: &str) -> bool {
    let first = |s: &str| s.split_whitespace().next().unwrap_or("").to_lowercase();
    POINTERS.contains(&first(reply).as_str()) && first(reply) != first(claim)
}

/// A reply that really is an edit of the claim: one line, different, and not much longer.
fn usable(claim: &str, reply: &str) -> Option<String> {
    let text = reply.trim();
    let words = |s: &str| s.split_whitespace().count();
    let edit = !text.is_empty()
        && !text.contains('\n')
        && !text.contains("CANNOT FIX")
        && text != claim.trim()
        && !lost_its_subject(claim, text)
        && words(text) as f64 <= FIX_GROWTH * words(claim) as f64;
    edit.then(|| text.to_string())
}

/// P(yes) from the first token's alternatives, counting only yes and no.
pub(super) fn yes_share(body: &serde_json::Value) -> Option<f64> {
    let top = body.pointer("/choices/0/logprobs/content/0/top_logprobs")?.as_array()?;
    let (mut yes, mut no) = (0.0, 0.0);
    for t in top {
        let p = t.get("logprob").and_then(|v| v.as_f64()).unwrap_or(f64::NEG_INFINITY).exp();
        match t.get("token").and_then(|v| v.as_str()).unwrap_or("").trim().to_lowercase().as_str() {
            "yes" => yes += p,
            "no" => no += p,
            _ => {}
        }
    }
    (yes + no > 0.0).then(|| yes / (yes + no))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    #[test]
    fn reads_the_share_of_yes() {
        let body = |t: serde_json::Value| serde_json::json!({"choices": [{"logprobs": {"content": [{"top_logprobs": t}]}}]});
        let p = yes_share(&body(serde_json::json!([{"token": "Yes", "logprob": -0.105}, {"token": " no", "logprob": -2.303}, {"token": "Maybe", "logprob": -1.0}]))).unwrap();
        assert!((p - 0.9).abs() < 0.01, "{p}");
        assert_eq!(yes_share(&body(serde_json::json!([{"token": "Maybe", "logprob": 0.0}]))), None);
        assert_eq!(yes_share(&serde_json::json!({"choices": []})), None);
    }

    #[test]
    fn keeps_only_replies_that_edit_the_claim() {
        let claim = "Constantinople fell on 29 May 1463.";
        assert_eq!(usable(claim, " Constantinople fell on 29 May 1453.\n").as_deref(), Some("Constantinople fell on 29 May 1453."));
        for bad in ["", "CANNOT FIX", claim, "Constantinople fell.\nIt was 1453.", "Constantinople, the capital of the Byzantine Empire, fell to the Ottomans on 29 May 1453."] {
            assert_eq!(usable(claim, bad), None, "{bad}");
        }
        assert_eq!(usable("The left ventricle pumps blood into the aorta.", "It is then pumped into the aorta."), None);
        assert!(usable("It fell in 1463.", "It fell in 1453.").is_some());
    }

    #[tokio::test]
    async fn steps_aside_for_a_question() {
        let _alone = super::super::TURN_TESTS.lock().await;
        let starts = std::sync::Arc::new(AtomicUsize::new(0));
        let s = starts.clone();
        let pass = tokio::spawn(async move {
            between_questions(|| {
                let n = s.fetch_add(1, Ordering::SeqCst);
                // The first try would never finish by itself.
                async move { tokio::time::sleep(Duration::from_secs(if n == 0 { 600 } else { 0 })).await }
            })
            .await
        });
        while starts.load(Ordering::SeqCst) == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        struct Quiet(std::sync::Mutex<Vec<super::super::StreamEvent>>);
        impl super::super::EventSink for Quiet {
            fn emit(&self, ev: super::super::StreamEvent) {
                self.0.lock().unwrap().push(ev);
            }
        }
        let sink = Quiet(Default::default());
        let turn = tokio::time::timeout(Duration::from_secs(2), super::super::take_turn(&sink)).await.expect("the question waited for the check");
        assert!(sink.0.lock().unwrap().is_empty(), "said it was queued behind another chat");
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(starts.load(Ordering::SeqCst), 1, "the check went on during the question");
        drop(turn);
        tokio::time::timeout(Duration::from_secs(2), pass).await.expect("the check never resumed").unwrap();
        assert_eq!(starts.load(Ordering::SeqCst), 2);
    }
}
