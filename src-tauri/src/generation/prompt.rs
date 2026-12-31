//! Prompt construction for grounded (sources) and direct (model-only) answers.
//! Spec: `knowledge_base/generation/grounded-prompt-specification.md`.

use super::ChatTurnMessage;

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

/// Keep the last `max_turns` turns, drop empties, merge same-role neighbours and make sure the
/// list starts with a user turn. Strict chat templates (Gemma, Qwen jinja) reject anything else.
pub fn sanitize_history(history: &[ChatTurnMessage], max_turns: usize, per_turn_chars: usize) -> Vec<ChatTurnMessage> {
    let mut out: Vec<ChatTurnMessage> = Vec::new();
    for turn in history.iter().filter(|t| t.role == "user" || t.role == "assistant") {
        let content = truncate_on_boundary(turn.content.trim(), per_turn_chars).to_string();
        if content.is_empty() {
            continue;
        }
        match out.last_mut() {
            Some(prev) if prev.role == turn.role => {
                prev.content.push_str("\n\n");
                prev.content.push_str(&content);
            }
            _ => out.push(ChatTurnMessage { role: turn.role.clone(), content }),
        }
    }
    if out.len() > max_turns {
        out.drain(..out.len() - max_turns);
    }
    while out.first().map(|t| t.role != "user").unwrap_or(false) {
        out.remove(0);
    }
    // The final message we append is a user turn, so history must end on an assistant turn.
    while out.last().map(|t| t.role == "user").unwrap_or(false) {
        out.pop();
    }
    out
}

/// Build the full message list.
/// `sources = Some(&[])` means grounded mode found nothing; `None` means direct mode.
pub fn build_messages(
    question: &str,
    sources: Option<&[PromptSource]>,
    attachment: Option<&Attachment>,
    history: &[ChatTurnMessage],
    attachment_budget: usize,
) -> Vec<ChatTurnMessage> {
    let has_sources = sources.map(|s| !s.is_empty()).unwrap_or(false);

    let mut system = if has_sources { GROUNDED_SYSTEM.to_string() } else { DIRECT_SYSTEM.to_string() };
    if attachment.is_some() {
        system.push_str(if has_sources { ATTACHMENT_RULE_GROUNDED } else { ATTACHMENT_RULE_DIRECT });
    }
    if sources.map(|s| s.is_empty()).unwrap_or(false) {
        system.push_str(NO_MATCH_RULE);
    }

    let mut user = String::new();
    if let Some(srcs) = sources.filter(|s| !s.is_empty()) {
        user.push_str("<sources>\n");
        for s in srcs {
            let section = if s.section.trim().is_empty() { "Introduction" } else { s.section };
            let own = if s.own { " (user's own)" } else { "" };
            user.push_str(&format!("[{}] {} — {}{}\n{}\n\n", s.index, s.title, section, own, s.text.trim()));
        }
        user.push_str("</sources>\n\n");
    }
    if let Some(att) = attachment {
        user.push_str(&attachment_block(att, attachment_budget));
    }
    if user.is_empty() {
        user.push_str(question);
    } else {
        user.push_str("Question: ");
        user.push_str(question);
    }

    let mut messages = vec![ChatTurnMessage { role: "system".into(), content: system }];
    messages.extend(sanitize_history(history, 6, 2400));
    messages.push(ChatTurnMessage { role: "user".into(), content: user });
    messages
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turn(role: &str, c: &str) -> ChatTurnMessage {
        ChatTurnMessage { role: role.into(), content: c.into() }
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
        let out = sanitize_history(&h, 10, 1000);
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
        let msgs = build_messages("Who wrote them?", Some(&srcs), None, &[], 1000);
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
        let direct = build_messages("hi", None, None, &[], 1000);
        assert!(direct[0].content.contains("no sources are attached"));
        assert_eq!(direct.last().unwrap().content, "hi");

        let none: [PromptSource; 0] = [];
        let no_match = build_messages("q", Some(&none), None, &[], 1000);
        assert!(no_match[0].content.contains("Nothing in the user's library matched"));
    }

    #[test]
    fn attachment_goes_in_user_turn() {
        let att = Attachment { title: "My \"draft\"", content: "Body text" };
        let msgs = build_messages("Critique this", None, Some(&att), &[], 1000);
        assert_eq!(msgs.iter().filter(|m| m.role == "system").count(), 1);
        assert!(msgs.last().unwrap().content.starts_with("<attached title=\"My 'draft'\">"));
    }
}
