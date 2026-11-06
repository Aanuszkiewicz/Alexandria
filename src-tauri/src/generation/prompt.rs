pub struct GroundedPromptBuilder;

impl GroundedPromptBuilder {
    pub const SYSTEM_INSTRUCTION: &'static str = r#"You are the grounded research engine within Research Studio. Your task is to synthesize 
an accurate answer to the user's question using ONLY the numbered context passages provided below.

Rules for generation:
1. Every factual assertion, date, number, specification, or claim MUST be immediately followed 
   by an exact citation marker matching the source index, e.g. [1] or [1][3].
2. Do not generalize or introduce external knowledge that cannot be verified by the provided context.
3. If the provided passages do not contain sufficient evidence to answer a question or sub-question, 
   explicitly state: "The local Wikipedia index does not contain verified records for [specific detail]."
4. Retain all technical distinctions, exact dates, and proper names exactly as stated in the sources."#;

    pub fn build(
        user_question: &str,
        passages: &[(usize, &str, &str, &str)], // (index, title, section, text)
    ) -> String {
        let mut context_block = String::new();
        for (idx, title, section, text) in passages {
            context_block.push_str(&format!(
                "[{}] Title: {} | Section: {}\n{}\n\n",
                idx, title, section, text
            ));
        }

        format!(
            "{}\n\nContext Passages:\n{}User Question: {}\n",
            Self::SYSTEM_INSTRUCTION,
            context_block,
            user_question
        )
    }
}
