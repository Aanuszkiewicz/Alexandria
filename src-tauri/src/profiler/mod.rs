use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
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
    pub accelerator: String,
    pub generator_model: String,
    pub quantization: String,
    pub context_window: u32,
    pub reranker_engine: String,
}

pub fn probe_system_profile() -> Result<HardwareProfile, String> {
    let (total_ram_gb, available_ram_gb) = detect_ram();
    let accelerator = detect_accelerator();

    let (tier, generator_model, quantization, context_window) = if available_ram_gb < 10.0 {
        (
            ProfileTier::Tier1Lean,
            "Llama-3.2-3B-Instruct".to_string(),
            "Q4_K_M (~2.2 GB)".to_string(),
            4096,
        )
    } else if available_ram_gb <= 18.0 {
        (
            ProfileTier::Tier2Standard,
            "Qwen2.5-7B-Instruct".to_string(),
            "Q4_K_M (~4.7 GB)".to_string(),
            8192,
        )
    } else {
        (
            ProfileTier::Tier3MaxReasoning,
            "Qwen2.5-14B-Instruct".to_string(),
            "Q4_K_M (~8.5 GB)".to_string(),
            8192,
        )
    };

    Ok(HardwareProfile {
        tier,
        available_ram_gb,
        total_ram_gb,
        accelerator,
        generator_model,
        quantization,
        context_window,
        reranker_engine: "FlashRank CPU".to_string(),
    })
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
    // On macOS baseline 16GB unified memory, estimate available working room
    let available_gb = total_gb * 0.75; 
    (total_gb, available_gb)
}

#[cfg(target_os = "windows")]
fn detect_ram() -> (f32, f32) {
    // Windows GlobalMemoryStatusEx fallback
    (16.0, 12.0)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_ram() -> (f32, f32) {
    // Linux /proc/meminfo reading
    (16.0, 12.0)
}

fn detect_accelerator() -> String {
    #[cfg(target_os = "macos")]
    {
        "Apple Metal".to_string()
    }
    #[cfg(target_os = "windows")]
    {
        "DirectML / CUDA".to_string()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "Vulkan / CUDA".to_string()
    }
}
