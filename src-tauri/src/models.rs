//! Local model catalog and active-model persistence.
//!
//! Every entry below was checked against the Hugging Face API (repo + exact filename + byte size)
//! on 2026-11-27. See `knowledge_base/hardware/model-catalog.md` for the selection rationale.

use serde::{Deserialize, Serialize};

/// How a model exposes chain-of-thought.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReasoningMode {
    /// No thinking mode.
    None,
    /// Thinking can be switched on/off per request (`chat_template_kwargs.enable_thinking`).
    Toggle,
    /// Always reasons before answering (DeepSeek-R1 distills, gpt-oss).
    Always,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelDefinition {
    pub id: String,
    pub name: String,
    pub family: String,
    /// "lean" | "standard" | "max"
    pub tier: String,
    pub filename: String,
    pub download_url: String,
    pub size_gb: f32,
    pub quantization: String,
    pub context_window: u32,
    /// Smallest total system RAM (GB) we consider comfortable for this model.
    pub min_ram_gb: f32,
    pub reasoning: ReasoningMode,
    /// Short label shown in the picker ("Best all-rounder for 16 GB").
    pub best_for: String,
    /// Older catalog entry: only listed if its weights are already on disk.
    pub legacy: bool,
}

/// Default when nothing has been chosen yet and nothing is installed.
pub const DEFAULT_MODEL_ID: &str = "qwen3.5-9b";

fn m(
    id: &str,
    name: &str,
    family: &str,
    tier: &str,
    repo: &str,
    filename: &str,
    size_gb: f32,
    quantization: &str,
    context_window: u32,
    min_ram_gb: f32,
    reasoning: ReasoningMode,
    best_for: &str,
    legacy: bool,
) -> ModelDefinition {
    ModelDefinition {
        id: id.into(),
        name: name.into(),
        family: family.into(),
        tier: tier.into(),
        filename: filename.into(),
        download_url: format!("https://huggingface.co/{}/resolve/main/{}", repo, filename),
        size_gb,
        quantization: quantization.into(),
        context_window,
        min_ram_gb,
        reasoning,
        best_for: best_for.into(),
        legacy,
    }
}

pub fn catalog() -> Vec<ModelDefinition> {
    use ReasoningMode::*;
    vec![
        // ---------- Lean: 8 GB Macs ----------
        m("qwen3.5-4b", "Qwen3.5 4B", "Qwen", "lean",
          "unsloth/Qwen3.5-4B-GGUF", "Qwen3.5-4B-Q4_K_M.gguf",
          2.74, "Q4_K_M", 16384, 8.0, Toggle, "Fast everyday Q&A", false),
        m("qwen3.5-2b", "Qwen3.5 2B", "Qwen", "lean",
          "unsloth/Qwen3.5-2B-GGUF", "Qwen3.5-2B-Q4_K_M.gguf",
          1.28, "Q4_K_M", 16384, 6.0, Toggle, "Smallest and fastest", false),
        m("gemma-4-e4b", "Gemma 4 E4B", "Gemma", "lean",
          "unsloth/gemma-4-E4B-it-GGUF", "gemma-4-E4B-it-Q4_K_M.gguf",
          4.98, "Q4_K_M", 16384, 10.0, Toggle, "Natural, readable prose", false),

        // ---------- Standard: 16 GB Macs ----------
        m("qwen3.5-9b", "Qwen3.5 9B", "Qwen", "standard",
          "unsloth/Qwen3.5-9B-GGUF", "Qwen3.5-9B-Q4_K_M.gguf",
          5.68, "Q4_K_M", 32768, 12.0, Toggle, "Best all-rounder for 16 GB", false),
        m("gemma-4-12b", "Gemma 4 12B", "Gemma", "standard",
          "unsloth/gemma-4-12b-it-GGUF", "gemma-4-12b-it-Q4_K_M.gguf",
          7.12, "Q4_K_M", 16384, 16.0, Toggle, "Long-form writing & summaries", false),
        m("deepseek-r1-0528-qwen3-8b", "DeepSeek R1 0528 (Qwen3 8B)", "DeepSeek", "standard",
          "unsloth/DeepSeek-R1-0528-Qwen3-8B-GGUF", "DeepSeek-R1-0528-Qwen3-8B-Q4_K_M.gguf",
          5.03, "Q4_K_M", 16384, 12.0, Always, "Step-by-step reasoning & math", false),
        m("granite-4.1-8b", "Granite 4.1 8B", "Granite", "standard",
          "unsloth/granite-4.1-8b-GGUF", "granite-4.1-8b-Q4_K_M.gguf",
          5.35, "Q4_K_M", 32768, 12.0, None, "Concise, literal answers", false),

        // ---------- Max: 24 GB+ Macs ----------
        m("qwen3.8-27b", "Qwen3.8 27B", "Qwen", "max",
          "unsloth/Qwen3.8-27B-GGUF", "Qwen3.8-27B-UD-Q4_K_M.gguf",
          16.56, "UD-Q4_K_M", 32768, 32.0, Toggle, "Strongest overall", false),
        m("qwen3.5-35b-a3b", "Qwen3.5 35B-A3B", "Qwen", "max",
          "unsloth/Qwen3.5-35B-A3B-GGUF", "Qwen3.5-35B-A3B-Q4_K_M.gguf",
          22.02, "Q4_K_M", 32768, 32.0, Toggle, "Big but fast (MoE)", false),
        m("gemma-4-26b-a4b", "Gemma 4 26B-A4B", "Gemma", "max",
          "unsloth/gemma-4-26B-A4B-it-GGUF", "gemma-4-26B-A4B-it-UD-Q4_K_M.gguf",
          16.95, "UD-Q4_K_M", 32768, 32.0, Toggle, "Long documents (MoE)", false),
        m("gpt-oss-20b", "gpt-oss 20B", "OpenAI", "max",
          "unsloth/gpt-oss-20b-GGUF", "gpt-oss-20b-Q4_K_M.gguf",
          11.62, "Q4_K_M", 32768, 24.0, Always, "Fast reasoning (MoE)", false),

        // ---------- Legacy (shown only when already installed) ----------
        // The official repo filename is lowercase; older builds saved it capitalized on disk.
        ModelDefinition {
            download_url: "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct-GGUF/resolve/main/qwen2.5-7b-instruct-q4_k_m.gguf".into(),
            ..m("qwen-2.5-7b", "Qwen2.5 7B", "Qwen", "standard",
                "Qwen/Qwen2.5-7B-Instruct-GGUF", "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
                4.68, "Q4_K_M", 16384, 12.0, None, "Previous default", true)
        },
        m("deepseek-r1-7b", "DeepSeek R1 Distill (Qwen 7B)", "DeepSeek", "standard",
          "unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF", "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf",
          4.68, "Q4_K_M", 16384, 12.0, Always, "Superseded by R1 0528", true),
    ]
}

pub fn find(id: &str) -> Option<ModelDefinition> {
    catalog().into_iter().find(|m| m.id == id)
}

/// The model we'd suggest for a machine with `total_ram_gb` of memory.
pub fn recommended_for_ram(total_ram_gb: f32) -> &'static str {
    if total_ram_gb < 12.0 {
        "qwen3.5-4b"
    } else if total_ram_gb < 32.0 {
        "qwen3.5-9b"
    } else {
        "qwen3.8-27b"
    }
}

pub fn models_dir() -> std::path::PathBuf {
    crate::storage::resolve_data_dir().join("models")
}

pub fn is_installed(def: &ModelDefinition) -> bool {
    models_dir().join(&def.filename).exists()
}

const ACTIVE_MODEL_KEY: &str = "active_model_id";

/// Resolve the model the engine should load:
/// 1. the persisted choice, if its weights are on disk
/// 2. otherwise the first installed model in catalog order
/// Returns `None` when nothing is installed.
pub fn resolve_active_model() -> Option<ModelDefinition> {
    let store = crate::get_state_store();
    if let Ok(Some(id)) = store.get_setting(ACTIVE_MODEL_KEY) {
        if let Some(def) = find(&id) {
            if is_installed(&def) {
                return Some(def);
            }
        }
    }
    catalog().into_iter().find(is_installed)
}

/// True when the user has explicitly chosen a model and its weights are still on disk.
pub fn persisted_model_installed() -> bool {
    crate::get_state_store()
        .get_setting(ACTIVE_MODEL_KEY)
        .ok()
        .flatten()
        .and_then(|id| find(&id))
        .map(|d| is_installed(&d))
        .unwrap_or(false)
}

pub fn persist_active_model(id: &str) -> Result<(), String> {
    crate::get_state_store().set_setting(ACTIVE_MODEL_KEY, id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_ids_are_unique_and_urls_well_formed() {
        let cat = catalog();
        let mut ids: Vec<_> = cat.iter().map(|m| m.id.clone()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), cat.len());
        for m in &cat {
            assert!(m.download_url.starts_with("https://huggingface.co/"));
            if !m.legacy {
                assert!(m.download_url.ends_with(&m.filename));
            }
            assert!(m.filename.ends_with(".gguf"));
        }
        assert!(find(DEFAULT_MODEL_ID).is_some());
    }

    #[test]
    fn recommendation_scales_with_ram() {
        assert_eq!(recommended_for_ram(8.0), "qwen3.5-4b");
        assert_eq!(recommended_for_ram(16.0), "qwen3.5-9b");
        assert_eq!(recommended_for_ram(64.0), "qwen3.8-27b");
    }
}
