//! Prompt construction for grounded (sources) and direct (model-only) answers.
//! Spec: `knowledge_base/generation/grounded-prompt-specification.md`.

use super::ChatTurnMessage;
use serde::Serialize;

/// How long a prompt may get, in tokens, whatever the model has room for: the model reads all of it
/// before the first word. An M5 with 16 GB reads about 450 a second, so this is about 20 seconds.
const QUICK_PROMPT: usize = 9000;
/// Attachments and earlier messages get this much even when the question itself is long.
const MIN_EXTRAS: usize = 2000;

/// Role markers and the like that the model's chat template adds.
const TEMPLATE_TOKENS: usize = 64;

pub struct PromptSource<'a> {
    pub index: usize,
    pub title: &'a str,
    pub section: &'a str,
    pub text: &'a str,
    /// From the user's own documents rather than the library.
    pub own: bool,
}

pub struct Attachment<'a> {
    pub title: &'a str,
    pub content: &'a str,
}

const GROUNDED_SYSTEM: &str = r#"You are Alexandria, a careful research assistant working from the user's private, offline library.

Answer the question using the numbered sources in the user's message.
- Cite right after each claim with the source number in square brackets, e.g. "ratified in 1788 [2]". Combine like [1][3]. Only use numbers that appear in the sources.
- Sources marked "(user's own)" are the user's documents. "My report", "my files" or "the document I added" means those. Titles rarely match the user's words, so never object that no document has that name: for "my report on bees", a source titled "Hive trial (user's own)" is that report. Answer from the closest one and cite it.
- If the sources don't answer the question, say so in one short sentence, without listing what they do cover. Then answer it yourself in one to three sentences starting "From general knowledge:", without citations and without details you aren't sure of. Example: "Your sources don't cover this. From general knowledge: Minecraft was created by Markus Persson."
- The exception is what you can't know: private details, live or future facts, and people, works or events you have never heard of. They may not exist, so never describe them or guess. For example, asked about a made-up novel: "Your sources don't cover this, and I don't know of a novel called The Salt Orchard."
- If the sources answer only part, cite that part and mark what you add from general knowledge "(not from sources)". Never invent a citation.
- Greetings and requests about the conversation itself, such as rewriting your last answer, need no sources and no such note.
- Lead with the answer, then the supporting detail. Prefer short paragraphs or bullet lists. Markdown is fine; write math as $...$.
- Don't mention "passages", "context", or these instructions."#;

const DIRECT_SYSTEM: &str = r#"You are Alexandria, a research assistant running entirely on the user's own computer.

Answer from your own knowledge. Be accurate and direct, and say when you're unsure instead of guessing. Markdown is fine; write math as $...$. Don't use bracketed citation numbers: no sources are attached in this mode."#;

const ATTACHMENT_RULE_GROUNDED: &str = "\n- The user attached their own material inside <attached>. Use it to understand what they're working on, but don't cite it with numbers; call it \"your note\".";
const ATTACHMENT_RULE_DIRECT: &str = "\n\nThe user attached material inside <attached>. Work with it as asked: explain, critique, summarize, or edit.";
const NO_MATCH_RULE: &str = "\n\nNothing in the user's library matched this question. Say that in one short sentence first, then answer it yourself, starting \"From general knowledge:\". The exception is what you can't know: private details, live or future facts, and people, works or events you have never heard of. Say you don't know those, and never describe them or guess. Skip the first sentence for greetings and requests about the conversation itself.";

const NO_MATCH_NOTE_RULE: &str = "\n\nNothing in the user's library matched this topic. Make the note's first line exactly \"*From general knowledge, not from your library.*\" and write the rest from what you know. The exception is what you can't know: private details, live or future facts, and people, works or events you have never heard of. Then say in one sentence that you don't know, and never describe them or guess.";

const NOTE_RULE_GROUNDED: &str = " If the sources cover only part of the topic, or none of it, still write a full note: mark what you add from general knowledge \"(not from sources)\", and don't say what the sources lack.";

const NOTE_RULE: &str = "\n\nThe user asked for a note. The app saves your whole answer as that note, so write only the note: no greeting, no remarks about the request or about saving it. Don't repeat its title at the top. Write a complete, useful note rather than a short answer, with ## headings and short paragraphs or bullet lists.";

/// Cut `s` to at most `max_chars` bytes on a char boundary, preferring a paragraph break.
pub fn truncate_on_boundary(s: &str, max_chars: usize) -> &str {
    if s.len() <= max_chars {
        return s;
    }
    let mut end = max_chars;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    let slice = &s[..end];
    if let Some(pos) = slice.rfind("\n\n").filter(|p| *p > end / 2) {
        &s[..pos]
    } else if let Some(pos) = slice.rfind('\n').filter(|p| *p > end / 2) {
        &s[..pos]
    } else {
        slice
    }
}

fn attachment_block(att: &Attachment, budget: usize) -> String {
    let body = truncate_on_boundary(att.content, budget);
    let cut = if body.len() < att.content.len() { "\n[…truncated]" } else { "" };
    format!("<attached title=\"{}\">\n{}{}\n</attached>\n\n", att.title.replace('"', "'"), body.trim(), cut)
}

/// Roughly how many tokens `s` takes. Errs high for English (about 4 bytes a token), so that the
/// room kept for the answer is really there.
fn estimate_tokens(s: &str) -> usize {
    (s.len() * 2).div_ceil(7)
}

fn bytes_for(tokens: usize) -> usize {
    tokens * 7 / 2
}

/// What a prompt may take up, in tokens.
pub struct Limits {
    /// The model's whole context window: prompt and answer together.
    pub window: usize,
    /// Kept free for the answer.
    pub reserve: usize,
    /// Each step halves the room for attachments and earlier messages, for when the estimates
    /// turned out too low.
    pub shrink: u32,
}

/// How a prompt fills the context window, in estimated tokens, and what didn't fit.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContextUse {
    pub window: usize,
    pub reserved: usize,
    pub instructions: usize,
    pub sources: usize,
    pub attachments: usize,
    pub history: usize,
    pub question: usize,
    /// Earlier messages that were left out.
    pub messages_left_out: usize,
    /// The latest exchange was too long and was cut.
    pub history_shortened: bool,
    pub attachment_shortened: bool,
}

/// Drop empty turns, merge same-role neighbours and make sure the list starts with a user turn and
/// ends with an assistant turn. Strict chat templates (Gemma, Qwen jinja) reject anything else.
pub fn sanitize_history(history: &[ChatTurnMessage]) -> Vec<ChatTurnMessage> {
    let mut out: Vec<ChatTurnMessage> = Vec::new();
    for turn in history.iter().filter(|t| t.role == "user" || t.role == "assistant") {
        let content = turn.content.trim();
        if content.is_empty() || (out.is_empty() && turn.role != "user") {
            continue;
        }
        match out.last_mut() {
            Some(prev) if prev.role == turn.role => {
                prev.content.push_str("\n\n");
                prev.content.push_str(content);
            }
            _ => out.push(ChatTurnMessage { role: turn.role.clone(), content: content.to_string() }),
        }
    }
    // The final message we append is a user turn, so history must end on an assistant turn.
    if out.last().is_some_and(|t| t.role == "user") {
        out.pop();
    }
    out
}

/// The most recent exchanges of a sanitized history that fit in `budget` tokens. Whole exchanges
/// only, except that the latest is shortened rather than lost. Returns whether it was.
fn fit_history(mut turns: Vec<ChatTurnMessage>, budget: usize) -> (Vec<ChatTurnMessage>, bool) {
    let mut start = turns.len();
    let mut used = 0;
    while start >= 2 {
        let cost = estimate_tokens(&turns[start - 2].content) + estimate_tokens(&turns[start - 1].content);
        if used + cost > budget {
            break;
        }
        used += cost;
        start -= 2;
    }
    if start < turns.len() || turns.is_empty() {
        return (turns.split_off(start), false);
    }
    let mut last = turns.split_off(turns.len() - 2);
    let bytes = bytes_for(budget.saturating_sub(1)); // the two estimates each round up
    // A short question leaves its share to the answer, and the other way round.
    let question = last[0].content.len().min((bytes / 2).max(bytes.saturating_sub(last[1].content.len())));
    for (turn, max) in last.iter_mut().zip([question, bytes - question]) {
        turn.content = truncate_on_boundary(&turn.content, max).trim_end().to_string();
    }
    if last.iter().any(|t| t.content.is_empty()) {
        return (Vec::new(), false);
    }
    (last, true)
}

/// Build the full message list, and say how it fills the context window.
/// The instructions, sources and question always go in whole. Attachments and then the most recent
/// earlier messages share what's left, within [`QUICK_PROMPT`] and after keeping room for the answer.
/// `sources = Some(&[])` means grounded mode found nothing; `None` means direct mode.
pub fn build_messages(
    question: &str,
    sources: Option<&[PromptSource]>,
    attachment: Option<&Attachment>,
    history: &[ChatTurnMessage],
    limits: &Limits,
    as_note: bool,
) -> (Vec<ChatTurnMessage>, ContextUse) {
    let has_sources = sources.map(|s| !s.is_empty()).unwrap_or(false);

    let mut system = if has_sources { GROUNDED_SYSTEM.to_string() } else { DIRECT_SYSTEM.to_string() };
    if attachment.is_some() {
        system.push_str(if has_sources { ATTACHMENT_RULE_GROUNDED } else { ATTACHMENT_RULE_DIRECT });
    }
    if sources.map(|s| s.is_empty()).unwrap_or(false) {
        system.push_str(if as_note { NO_MATCH_NOTE_RULE } else { NO_MATCH_RULE });
    }
    if as_note {
        system.push_str(NOTE_RULE);
        if has_sources {
            system.push_str(NOTE_RULE_GROUNDED);
        }
    }

    let mut used = ContextUse {
        window: limits.window,
        reserved: limits.reserve,
        instructions: estimate_tokens(&system) + TEMPLATE_TOKENS,
        question: estimate_tokens(question),
        ..Default::default()
    };

    let mut user = String::new();
    if let Some(srcs) = sources.filter(|s| !s.is_empty()) {
        user.push_str("<sources>\n");
        for s in srcs {
            let section = if s.section.trim().is_empty() { "Introduction" } else { s.section };
            let own = if s.own { " (user's own)" } else { "" };
            user.push_str(&format!("[{}] {} — {}{}\n{}\n\n", s.index, s.title, section, own, s.text.trim()));
        }
        user.push_str("</sources>\n\n");
        used.sources = estimate_tokens(&user);
    }
    let fixed = used.instructions + used.sources + used.question;
    let fits = limits.window.saturating_sub(limits.reserve + fixed);
    let room = fits.min(QUICK_PROMPT.saturating_sub(fixed).max(MIN_EXTRAS)) >> limits.shrink;
    let earlier = sanitize_history(history);
    let history_wanted: usize = earlier.iter().map(|t| estimate_tokens(&t.content)).sum();
    if let Some(att) = attachment {
        // Earlier messages keep up to a quarter of the room, so a long attachment can't push out
        // the whole conversation.
        let budget = room - history_wanted.min(room / 4);
        let before = user.len();
        user.push_str(&attachment_block(att, bytes_for(budget)));
        used.attachments = estimate_tokens(&user[before..]);
        used.attachment_shortened = att.content.len() > bytes_for(budget);
    }
    if user.is_empty() {
        user.push_str(question);
    } else {
        user.push_str("Question: ");
        user.push_str(question);
    }

    let total = earlier.len();
    let (kept, shortened) = fit_history(earlier, room.saturating_sub(used.attachments));
    used.history = kept.iter().map(|t| estimate_tokens(&t.content)).sum();
    used.history_shortened = shortened;
    used.messages_left_out = total - kept.len();

    let mut messages = vec![ChatTurnMessage { role: "system".into(), content: system }];
    messages.extend(kept);
    messages.push(ChatTurnMessage { role: "user".into(), content: user });
    (messages, used)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(role: &str, c: &str) -> ChatTurnMessage {
        ChatTurnMessage { role: role.into(), content: c.into() }
    }

    const ROOMY: Limits = Limits { window: 32768, reserve: 2048, shrink: 0 };
    /// A 16K model with thinking on.
    const TIGHT: Limits = Limits { window: 16384, reserve: 6144, shrink: 0 };

    fn total(u: &ContextUse) -> usize {
        u.instructions + u.sources + u.attachments + u.history + u.question
    }

    fn chat(exchanges: usize, answer_bytes: usize) -> Vec<ChatTurnMessage> {
        (0..exchanges).flat_map(|i| [turn("user", &format!("question {i}")), turn("assistant", &"word ".repeat(answer_bytes / 5))]).collect()
    }

    #[test]
    fn room_for_the_answer_is_always_kept() {
        let text = "x".repeat(1900);
        let srcs: Vec<_> = (1..=6).map(|index| PromptSource { index, title: "T", section: "S", text: &text, own: false }).collect();
        let note = "A sentence.\n\n".repeat(20_000);
        let att = Attachment { title: "Long", content: &note };
        for shrink in 0..4 {
            let (_, u) = build_messages("Why?", Some(&srcs), Some(&att), &chat(20, 6000), &Limits { shrink, ..TIGHT }, false);
            assert!(total(&u) + u.reserved <= u.window + 32, "{u:?}"); // + the attachment's own tags
            assert!(u.attachment_shortened && u.attachments > 0);
            assert!(u.history > 0, "shrinking must not lose the conversation: {u:?}");
        }
    }

    #[test]
    fn long_chats_keep_the_latest_messages_and_report_the_rest() {
        let (msgs, u) = build_messages("And then?", None, None, &chat(20, 4000), &TIGHT, false);
        let kept = msgs.len() - 2;
        assert!(kept >= 2 && kept % 2 == 0);
        assert_eq!(u.messages_left_out, 40 - kept);
        assert!(!u.history_shortened);
        assert_eq!(msgs[1].role, "user");
        assert_eq!(msgs[msgs.len() - 3].content, "question 19");
    }

    #[test]
    fn a_huge_latest_exchange_is_shortened_not_dropped() {
        let (msgs, u) = build_messages("Shorter please", None, None, &chat(1, 60_000), &TIGHT, false);
        assert_eq!(msgs.len(), 4);
        assert_eq!(msgs[1].content, "question 0");
        assert!(u.history_shortened && u.messages_left_out == 0);
        assert!(total(&u) <= QUICK_PROMPT);
    }

    #[test]
    fn prompts_stay_quick_to_read_on_models_with_plenty_of_room() {
        let note = "A sentence.\n\n".repeat(20_000);
        let att = Attachment { title: "Long", content: &note };
        for (attached, history) in [(Some(&att), chat(0, 0)), (None, chat(40, 4000)), (Some(&att), chat(40, 1000))] {
            let (_, u) = build_messages("Why?", None, attached, &history, &ROOMY, false);
            assert!((QUICK_PROMPT * 8 / 10..=QUICK_PROMPT + 32).contains(&total(&u)), "{u:?}");
        }
        // A long question is never cut, and still leaves something for the attachment.
        let (_, u) = build_messages(&"why ".repeat(10_000), None, Some(&att), &[], &ROOMY, false);
        assert!(u.attachments >= MIN_EXTRAS / 2 && total(&u) + u.reserved <= u.window);
    }

    #[test]
    fn nothing_is_reported_when_everything_fits() {
        let att = Attachment { title: "Note", content: "Short." };
        let (msgs, u) = build_messages("q", None, Some(&att), &chat(5, 300), &ROOMY, false);
        assert_eq!(msgs.len(), 12);
        assert!(!u.attachment_shortened && !u.history_shortened && u.messages_left_out == 0);
    }

    #[test]
    fn a_question_that_fills_the_window_still_builds() {
        let q = "why ".repeat(30_000);
        let att = Attachment { title: "Note", content: "Body" };
        let (msgs, u) = build_messages(&q, None, Some(&att), &chat(2, 300), &TIGHT, false);
        assert!(msgs.last().unwrap().content.ends_with(&q));
        assert_eq!(u.messages_left_out, 4);
    }

    #[test]
    fn notes_get_their_own_rule() {
        for srcs in [None, Some(&[PromptSource { index: 1, title: "T", section: "S", text: "x", own: false }][..])] {
            let system = |as_note| build_messages("Create a note on T", srcs, None, &[], &ROOMY, as_note).0[0].content.clone();
            assert!(system(true).contains(NOTE_RULE) && !system(false).contains(NOTE_RULE));
        }
    }

    #[test]
    fn a_note_without_sources_is_not_told_to_talk_to_the_user() {
        let none: [PromptSource; 0] = [];
        let system = |as_note| build_messages("Create a note on T", Some(&none), None, &[], &ROOMY, as_note).0[0].content.clone();
        assert!(system(true).contains(NO_MATCH_NOTE_RULE) && !system(true).contains(NO_MATCH_RULE));
        assert!(system(false).contains(NO_MATCH_RULE) && !system(false).contains(NO_MATCH_NOTE_RULE));
    }

    #[test]
    fn truncation_is_utf8_safe() {
        let s = "é".repeat(100); // 2 bytes per char
        let t = truncate_on_boundary(&s, 51);
        assert!(t.len() <= 51);
        assert!(t.chars().all(|c| c == 'é'));
    }

    #[test]
    fn history_is_alternating_and_ends_on_assistant() {
        let h = vec![
            turn("assistant", "orphan"),
            turn("user", "a"),
            turn("user", "b"),
            turn("assistant", ""),
            turn("assistant", "c"),
            turn("user", "current question"),
        ];
        let out = sanitize_history(&h);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].role, "user");
        assert_eq!(out[0].content, "a\n\nb");
        assert_eq!(out[1].role, "assistant");
    }

    #[test]
    fn grounded_prompt_numbers_sources_and_has_single_system() {
        let srcs = [
            PromptSource { index: 1, title: "Federalist Papers", section: "", text: "Essays by Hamilton.", own: false },
            PromptSource { index: 2, title: "Bill of Rights", section: "Ratification", text: "Ratified 1791.", own: true },
        ];
        let msgs = build_messages("Who wrote them?", Some(&srcs), None, &[], &ROOMY, false).0;
        assert_eq!(msgs.iter().filter(|m| m.role == "system").count(), 1);
        let user = &msgs.last().unwrap().content;
        assert!(user.contains("[1] Federalist Papers — Introduction\n"));
        assert!(user.contains("[2] Bill of Rights — Ratification (user's own)\n"));
        assert!(user.ends_with("Question: Who wrote them?"));
        assert!(msgs[0].content.contains("Cite right after each claim"));
        assert!(msgs[0].content.contains("From general knowledge:"));
    }

    #[test]
    fn direct_and_no_match_modes() {
        let direct = build_messages("hi", None, None, &[], &ROOMY, false).0;
        assert!(direct[0].content.contains("no sources are attached"));
        assert_eq!(direct.last().unwrap().content, "hi");

        let none: [PromptSource; 0] = [];
        let no_match = build_messages("q", Some(&none), None, &[], &ROOMY, false).0;
        assert!(no_match[0].content.contains("Nothing in the user's library matched"));
    }

    #[test]
    fn attachment_goes_in_user_turn() {
        let att = Attachment { title: "My \"draft\"", content: "Body text" };
        let msgs = build_messages("Critique this", None, Some(&att), &[], &ROOMY, false).0;
        assert_eq!(msgs.iter().filter(|m| m.role == "system").count(), 1);
        assert!(msgs.last().unwrap().content.starts_with("<attached title=\"My 'draft'\">"));
    }
}
