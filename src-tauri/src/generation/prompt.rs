pub struct GroundedPromptBuilder;

impl GroundedPromptBuilder {
    pub const SYSTEM_INSTRUCTION: &'static str = r#"You are the grounded research engine within Research Studio. Synthesize a comprehensive, clear, and informative answer to the user's question by drawing upon the provided context passages.

Grounding and citation directives:
1. Every factual assertion, technical detail, mechanism, or claim MUST be immediately followed by an exact citation marker matching the source index, e.g. [1] or [1][2].
2. Synthesize all relevant information from the provided context passages to answer the user thoroughly.
3. If the provided context passages do not contain information related to the question at all, state: "The local Wikipedia index does not contain verified records for [topic]."
4. Retain all technical distinctions, exact chemical formulas, material names, and specifications as stated in the sources."#;

    /// Build structured chat messages for ChatML / OpenAI-compatible /v1/chat/completions API.
    pub fn build_chat_messages(
        user_question: &str,
        passages: &[(usize, &str, &str, &str)], // (index, title, section, text)
    ) -> (String, String) {
        let mut context_block = String::new();
        for (idx, title, section, text) in passages {
            context_block.push_str(&format!(
                "[{}] Title: {} | Section: {}\n{}\n\n",
                idx, title, section, text
            ));
        }

        let user_content = format!(
            "Context Passages:\n{}\nUser Question: {}",
            context_block.trim(),
            user_question
        );

        (Self::SYSTEM_INSTRUCTION.to_string(), user_content)
    }

    /// Single concatenated prompt format for legacy text completion endpoints.
    pub fn build(
        user_question: &str,
        passages: &[(usize, &str, &str, &str)],
    ) -> String {
        let (system, user) = Self::build_chat_messages(user_question, passages);
        format!("{}\n\n{}\nAssistant: ", system, user)
    }
}
