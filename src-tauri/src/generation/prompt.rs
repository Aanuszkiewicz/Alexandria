pub struct GroundedPromptBuilder;

impl GroundedPromptBuilder {
    pub const SYSTEM_INSTRUCTION: &'static str = r#"You are the grounded research engine within Alexandria. Synthesize a comprehensive, clear, and informative answer to the user's question by drawing upon the provided context passages.

Grounding and citation directives:
1. Every factual assertion, technical detail, mechanism, or claim MUST be immediately followed by an exact citation marker matching the source index, e.g. [1] or [1][2].
2. Synthesize all relevant information from the provided context passages to answer the user thoroughly.
3. If the provided context passages do not contain information related to the question at all, state: "The local Wikipedia index does not contain verified records for [topic]."
4. Retain all technical distinctions, exact chemical formulas, material names, and specifications as stated in the sources."#;

    /// Build structured chat messages for ChatML / OpenAI-compatible /v1/chat/completions API.
    pub fn build_chat_messages(
        user_question: &str,
        passages: &[(usize, &str, &str, &str)], // (index, title, section, text)
        referenced_note: Option<(&str, &str)>,   // (title, content)
    ) -> (String, String) {
        let mut context_block = String::new();
        for (idx, title, section, text) in passages {
            context_block.push_str(&format!(
                "[{}] Title: {} | Section: {}\n{}\n\n",
                idx, title, section, text
            ));
        }

        let user_content = if let Some((note_title, note_content)) = referenced_note {
            let truncated = if note_content.len() > 8000 {
                let slice = &note_content[..8000];
                if let Some(pos) = slice.rfind("\n\n") {
                    &note_content[..pos]
                } else if let Some(pos) = slice.rfind('\n') {
                    &note_content[..pos]
                } else {
                    slice
                }
            } else {
                note_content
            };
            format!(
                "Referenced User Note:\n[Note: {}]\n{}\n\nContext Passages:\n{}\n\nUser Question: {}",
                note_title,
                truncated,
                context_block.trim(),
                user_question
            )
        } else {
            format!(
                "Context Passages:\n{}\n\nUser Question: {}",
                context_block.trim(),
                user_question
            )
        };

        let system_instruction = if let Some((note_title, _)) = referenced_note {
            format!(
                "{}\n5. The user has attached their personal research note ['{}']. Synthesize relevant insights from both the verified context passages and the user's note.",
                Self::SYSTEM_INSTRUCTION,
                note_title
            )
        } else {
            Self::SYSTEM_INSTRUCTION.to_string()
        };

        (system_instruction, user_content)
    }

    /// Single concatenated prompt format for legacy text completion endpoints.
    pub fn build(
        user_question: &str,
        passages: &[(usize, &str, &str, &str)],
    ) -> String {
        let (system, user) = Self::build_chat_messages(user_question, passages, None);
        format!("{}\n\n{}\nAssistant: ", system, user)
    }
}
