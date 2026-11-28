use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ProfileTier {
    Tier1Lean,
    Tier2Standard,
    Tier3MaxReasoning,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HardwareProfile {
    pub tier: ProfileTier,
    pub available_ram_gb: f32,
    pub total_ram_gb: f32,
    pub cpu_cores: u32,
    pub accelerator: String,
    pub chip_name: String,
    pub generator_model: String,
    pub quantization: String,
    pub context_window: u32,
    pub gpu_layers: u32,
    pub reranker_engine: String,
}

impl HardwareProfile {
    pub fn is_metal_accelerated(&self) -> bool {
        self.accelerator.contains("Metal")
    }
}

pub fn probe_system_profile() -> Result<HardwareProfile, String> {
    let (total_ram_gb, available_ram_gb) = detect_ram();
    let cpu_cores = detect_cpu_cores();
    let (accelerator, chip_name) = detect_accelerator();

    let (tier, generator_model, quantization, context_window, gpu_layers) =
        determine_tier_allocation(total_ram_gb);

    Ok(HardwareProfile {
        tier,
        available_ram_gb,
        total_ram_gb,
        cpu_cores,
        accelerator,
        chip_name,
        generator_model,
        quantization,
        context_window,
        gpu_layers,
        reranker_engine: "MS MARCO MiniLM-L6 cross-encoder (ONNX, CPU)".to_string(),
    })
}

/// Operating profile per [[hardware-profiling-and-memory-matrix]], keyed on *total* RAM
/// (available RAM fluctuates with whatever else is open). The recommended model comes from
/// [[model-catalog]]: <12 GB → Qwen3.5 4B, 12–32 GB → Qwen3.5 9B, ≥32 GB → Qwen3.8 27B.
pub fn determine_tier_allocation(
    total_ram_gb: f32,
) -> (ProfileTier, String, String, u32, u32) {
    let rec = crate::models::find(crate::models::recommended_for_ram(total_ram_gb))
        .expect("recommended model must exist in catalog");
    let tier = match rec.tier.as_str() {
        "lean" => ProfileTier::Tier1Lean,
        "max" => ProfileTier::Tier3MaxReasoning,
        _ => ProfileTier::Tier2Standard,
    };
    (
        tier,
        rec.name.clone(),
        format!("{} (~{:.1} GB)", rec.quantization, rec.size_gb),
        rec.context_window,
        999, // offload every layer; llama.cpp clamps to the model's layer count
    )
}

fn detect_cpu_cores() -> u32 {
    #[cfg(target_os = "macos")]
    {
        let mut ncpu: u32 = 0;
        let mut len = std::mem::size_of::<u32>();
        let name = std::ffi::CString::new("hw.ncpu").unwrap();
        unsafe {
            if libc::sysctlbyname(
                name.as_ptr(),
                &mut ncpu as *mut _ as *mut libc::c_void,
                &mut len,
                std::ptr::null_mut(),
                0,
            ) == 0 && ncpu > 0 {
                return ncpu;
            }
        }
    }
    std::thread::available_parallelism().map(|p| p.get() as u32).unwrap_or(8)
}

#[cfg(target_os = "macos")]
fn detect_ram() -> (f32, f32) {
    let mut memsize: u64 = 0;
    let mut len = std::mem::size_of::<u64>();
    let sysctl_name = std::ffi::CString::new("hw.memsize").unwrap();

    unsafe {
        libc::sysctlbyname(
            sysctl_name.as_ptr(),
            &mut memsize as *mut _ as *mut libc::c_void,
            &mut len,
            std::ptr::null_mut(),
            0,
        );
    }

    let total_gb = (memsize as f64 / (1024.0 * 1024.0 * 1024.0)) as f32;
    // On macOS unified memory, headroom reservation leaves ~75% for working set
    let available_gb = total_gb * 0.75;
    (total_gb, available_gb)
}

#[cfg(target_os = "windows")]
fn detect_ram() -> (f32, f32) {
    // Windows fallback
    (16.0, 12.0)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_ram() -> (f32, f32) {
    // Linux /proc/meminfo parser
    if let Ok(content) = std::fs::read_to_string("/proc/meminfo") {
        let mut total_kb = 0u64;
        let mut avail_kb = 0u64;
        for line in content.lines() {
            if line.starts_with("MemTotal:") {
                total_kb = line
                    .split_whitespace()
                    .nth(1)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0);
            } else if line.starts_with("MemAvailable:") {
                avail_kb = line
                    .split_whitespace()
                    .nth(1)
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(0);
            }
        }
        if total_kb > 0 {
            let total_gb = (total_kb as f64 / (1024.0 * 1024.0)) as f32;
            let avail_gb = if avail_kb > 0 {
                (avail_kb as f64 / (1024.0 * 1024.0)) as f32
            } else {
                total_gb * 0.70
            };
            return (total_gb, avail_gb);
        }
    }
    (16.0, 12.0)
}

fn detect_accelerator() -> (String, String) {
    #[cfg(target_os = "macos")]
    {
        // Query CPU brand string on macOS (e.g. "Apple M5", "Apple M3 Pro", "Apple M2 Max")
        let mut buffer = [0u8; 128];
        let mut len = buffer.len();
        let name = std::ffi::CString::new("machdep.cpu.brand_string").unwrap();
        let chip = unsafe {
            if libc::sysctlbyname(
                name.as_ptr(),
                buffer.as_mut_ptr() as *mut libc::c_void,
                &mut len,
                std::ptr::null_mut(),
                0,
            ) == 0 {
                let bytes = &buffer[..len.saturating_sub(1)];
                String::from_utf8_lossy(bytes).trim().to_string()
            } else {
                "Apple Silicon".to_string()
            }
        };

        ("Apple Metal".to_string(), chip)
    }
    #[cfg(target_os = "windows")]
    {
        ("DirectML / CUDA".to_string(), "DirectX 12 Compute Device".to_string())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        ("Vulkan / CUDA".to_string(), "Vulkan Compute Device".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tier_matrix_allocation() {
        let (tier1, model1, quant1, _, _) = determine_tier_allocation(8.0);
        assert_eq!(tier1, ProfileTier::Tier1Lean);
        assert_eq!(model1, "Qwen3.5 4B");
        assert!(quant1.contains("Q4_K_M"));

        let (tier2, model2, _, ctx2, _) = determine_tier_allocation(16.0);
        assert_eq!(tier2, ProfileTier::Tier2Standard);
        assert_eq!(model2, "Qwen3.5 9B");
        assert!(ctx2 >= 16384);

        let (tier3, model3, _, _, _) = determine_tier_allocation(64.0);
        assert_eq!(tier3, ProfileTier::Tier3MaxReasoning);
        assert_eq!(model3, "Qwen3.8 27B");
    }

    #[test]
    fn test_system_probe() {
        let profile = probe_system_profile().expect("probe_system_profile failed");
        assert!(profile.total_ram_gb > 0.0);
        assert!(profile.available_ram_gb > 0.0);
        assert!(profile.cpu_cores > 0);
        assert!(!profile.accelerator.is_empty());
        assert!(!profile.chip_name.is_empty());
    }
}
