//! Local model catalog and active-model persistence.
//!
//! Every entry below was checked against the Hugging Face API (repo + exact filename + byte size)
//! on 2026-12-30, and is pinned: `revision` fixes the exact upload and `sha256` is checked after
//! download, so everyone gets the same bytes. To update an entry, change all of them together.
//! See `knowledge_base/hardware/model-catalog.md` for the selection rationale.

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
    #[serde(skip)]
    pub size: u64,
    /// Checksum Hugging Face publishes for the file.
    #[serde(skip)]
    pub sha256: String,
    pub quantization: String,
    pub context_window: u32,
    /// Smallest Mac, by memory (GB), that runs this model comfortably. See `min_ram_gb`.
    pub min_ram_gb: f32,
    pub reasoning: ReasoningMode,
    /// Short label shown in the picker ("Best all-rounder for 16 GB").
    pub best_for: String,
    /// Older catalog entry: only listed if its weights are already on disk.
    pub legacy: bool,
}

/// Default when nothing has been chosen yet and nothing is installed.
pub const DEFAULT_MODEL_ID: &str = "qwen3.5-9b";

/// The engine's buffers besides the model and its context: 0.4 GB, measured with Qwen3.5 9B.
const ENGINE_MB: u64 = 400;
/// Our search models, plus an allowance for macOS and other apps.
const SYSTEM_MB: u64 = 4_700;
/// Share of memory the GPU can use. macOS allows 74% on a 16 GB Mac; this leaves a little room.
const GPU_PERCENT: u64 = 70;
/// Memory sizes Apple Silicon Macs come with.
const MAC_MEMORY_GB: [u32; 8] = [8, 16, 18, 24, 32, 36, 48, 64];

/// The smallest Mac whose memory holds everything, and whose GPU share holds the engine.
fn min_ram_gb(size: u64, context_mb: u32) -> f32 {
    let engine = size + (context_mb as u64 + ENGINE_MB) * 1_000_000;
    let needed = (engine + SYSTEM_MB * 1_000_000).max(engine * 100 / GPU_PERCENT);
    let fits = |gb: &&u32| (**gb as u64) << 30 >= needed;
    MAC_MEMORY_GB.iter().find(fits).copied().unwrap_or(128) as f32
}

/// `context_mb` is the memory the whole context window takes. `scripts/check-models.py --catalog`
/// works it out from the settings published in the model file, and checks the values below.
fn m(
    id: &str,
    name: &str,
    family: &str,
    tier: &str,
    repo: &str,
    revision: &str,
    filename: &str,
    size: u64,
    sha256: &str,
    quantization: &str,
    context_window: u32,
    context_mb: u32,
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
        download_url: format!("https://huggingface.co/{}/resolve/{}/{}", repo, revision, filename),
        size_gb: size as f32 / 1e9,
        size,
        sha256: sha256.into(),
        quantization: quantization.into(),
        context_window,
        min_ram_gb: min_ram_gb(size, context_mb),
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
          "unsloth/Qwen3.5-4B-GGUF", "e87f176479d0855a907a41277aca2f8ee7a09523", "Qwen3.5-4B-Q4_K_M.gguf",
          2_740_937_888, "00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4",
          "Q4_K_M", 16384, 537, Toggle, "Fast everyday Q&A", false),
        m("qwen3.5-2b", "Qwen3.5 2B", "Qwen", "lean",
          "unsloth/Qwen3.5-2B-GGUF", "f6d5376be1edb4d416d56da11e5397a961aca8ae", "Qwen3.5-2B-Q4_K_M.gguf",
          1_280_835_840, "aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223",
          "Q4_K_M", 16384, 201, Toggle, "Smallest and fastest", false),
        m("gemma-4-e4b", "Gemma 4 E4B", "Gemma", "lean",
          "unsloth/gemma-4-E4B-it-GGUF", "bfc15c382204943c3a8fff0c750b94ae2364d7a3", "gemma-4-E4B-it-Q4_K_M.gguf",
          4_977_171_584, "85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87",
          "Q4_K_M", 16384, 310, Toggle, "Natural, readable prose", false),

        // ---------- Standard: 16 GB Macs ----------
        m("qwen3.5-9b", "Qwen3.5 9B", "Qwen", "standard",
          "unsloth/Qwen3.5-9B-GGUF", "3885219b6810b007914f3a7950a8d1b469d598a5", "Qwen3.5-9B-Q4_K_M.gguf",
          5_680_522_464, "03b74727a860a56338e042c4420bb3f04b2fec5734175f4cb9fa853daf52b7e8",
          "Q4_K_M", 32768, 1074, Toggle, "Best all-rounder for 16 GB", false),
        m("gemma-4-12b", "Gemma 4 12B", "Gemma", "standard",
          "unsloth/gemma-4-12b-it-GGUF", "fc034cfff751157913579611efad8462ac1be606", "gemma-4-12b-it-Q4_K_M.gguf",
          7_121_861_440, "0a270ec9fe6b34f4a0d33992b6135117b484ebc4766ab76b51d4ae8c457e4c42",
          "Q4_K_M", 16384, 772, Toggle, "Long-form writing & summaries", false),
        m("deepseek-r1-0528-qwen3-8b", "DeepSeek R1 0528 (Qwen3 8B)", "DeepSeek", "standard",
          "unsloth/DeepSeek-R1-0528-Qwen3-8B-GGUF", "eb48357c179d34dbf515983f798dfb8752a0f261", "DeepSeek-R1-0528-Qwen3-8B-Q4_K_M.gguf",
          5_027_785_216, "a86349a4180c4e6bb43f874c29c404fa2be3f90b15509bd6d86f697dba724ec1",
          "Q4_K_M", 16384, 2416, Always, "Step-by-step reasoning & math", false),
        m("granite-4.1-8b", "Granite 4.1 8B", "Granite", "standard",
          "unsloth/granite-4.1-8b-GGUF", "6f9671f73eb03273bc09319194b8a4e810e03a8f", "granite-4.1-8b-Q4_K_M.gguf",
          5_347_915_136, "0f45c1af986e9900bb3b6ba46a25937e1bb80426935bc242d88c9ca90e9f5c88",
          "Q4_K_M", 32768, 5369, None, "Concise, literal answers", false),

        // ---------- Max: 24 GB+ Macs ----------
        m("qwen3.8-27b", "Qwen3.8 27B", "Qwen", "max",
          "unsloth/Qwen3.8-27B-GGUF", "4af51b3542f775b0a8e4b310bfb3f17e01c306c9", "Qwen3.8-27B-UD-Q4_K_M.gguf",
          16_564_259_744, "1bce504dfecd84153666928a41d8a66706f0158d3a317bc5196b72819d7dc529",
          "UD-Q4_K_M", 32768, 2147, Toggle, "Strongest overall", false),
        m("qwen3.5-35b-a3b", "Qwen3.5 35B-A3B", "Qwen", "max",
          "unsloth/Qwen3.5-35B-A3B-GGUF", "bc014a17be43adabd7066b7a86075ff935c6a4e2", "Qwen3.5-35B-A3B-Q4_K_M.gguf",
          22_016_023_168, "3b46d1066bc91cc2d613e3bc22ce691dd77e6f0d33c9060690d24ce6de494375",
          "Q4_K_M", 32768, 671, Toggle, "Big but fast (MoE)", false),
        m("gemma-4-26b-a4b", "Gemma 4 26B-A4B", "Gemma", "max",
          "unsloth/gemma-4-26B-A4B-it-GGUF", "c099eb48e663fd284577b04978a94ffccb261841", "gemma-4-26B-A4B-it-UD-Q4_K_M.gguf",
          16_947_541_728, "f2c28b3dc4776931ac6f879e11f203dec637ea0f14267a86ec8f6165f63f293f",
          "UD-Q4_K_M", 32768, 986, Toggle, "Long documents (MoE)", false),
        m("gpt-oss-20b", "gpt-oss 20B", "OpenAI", "max",
          "unsloth/gpt-oss-20b-GGUF", "d449b42d93e1c2c7bda5312f5c25c8fb91dfa9b4", "gpt-oss-20b-Q4_K_M.gguf",
          11_624_759_488, "c27536640e410032865dc68781d80a08b98f8db5e93575919af8ccc0568aeb4f",
          "Q4_K_M", 32768, 821, Always, "Fast reasoning (MoE)", false),

        // ---------- Legacy (shown only when already installed) ----------
        // No longer published as a single file, so it can't be downloaded again.
        m("qwen-2.5-7b", "Qwen2.5 7B", "Qwen", "standard",
          "Qwen/Qwen2.5-7B-Instruct-GGUF", "", "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
          4_683_073_536, "",
          "Q4_K_M", 16384, 940, None, "Previous default", true),
        m("deepseek-r1-7b", "DeepSeek R1 Distill (Qwen 7B)", "DeepSeek", "standard",
          "unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF", "097680e4eed7a83b3df6b0bb5e5134099cadf1b0", "DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf",
          4_683_073_248, "78272d8d32084548bd450394a560eb2d70de8232ab96a725769b1f9171235c1c",
          "Q4_K_M", 16384, 940, Always, "Superseded by R1 0528", true),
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

    #[test]
    fn recommended_models_fit_their_macs() {
        for gb in [8.0, 16.0, 18.0, 24.0, 32.0, 64.0] {
            let model = find(recommended_for_ram(gb)).unwrap();
            assert!(model.min_ram_gb <= gb, "{} needs {} GB, not {}", model.name, model.min_ram_gb, gb);
        }
    }

    #[test]
    fn memory_counts_the_context_as_well_as_the_file() {
        assert_eq!(min_ram_gb(5_350_000_000, 500), 16.0);
        assert_eq!(min_ram_gb(2_740_000_000, 537), 8.0);
        // Same file, much larger context.
        assert_eq!(min_ram_gb(2_740_000_000, 5_369), 16.0);
        // Fits in 24 GB, but not in the part the GPU can use.
        assert_eq!(min_ram_gb(16_560_000_000, 2_147), 32.0);
    }
}
