pub mod lance;
pub mod tantivy;
pub mod state;

pub use lance::WikiChunkRecord;

use std::path::PathBuf;
use std::sync::OnceLock;

/// Set once at startup from Tauri's per-user app data directory (release builds).
static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Environment override for the data directory (corpus, models, app state).
pub const DATA_DIR_ENV: &str = "ALEXANDRIA_DATA_DIR";

/// Pin the data directory for the rest of the process. Call before anything touches storage.
/// Returns the directory actually in effect (an env override or an earlier call wins).
pub fn init_data_dir(dir: PathBuf) -> PathBuf {
    if let Some(env_dir) = env_override() {
        return env_dir;
    }
    let _ = std::fs::create_dir_all(&dir);
    DATA_DIR.get_or_init(|| dir).clone()
}

fn env_override() -> Option<PathBuf> {
    // `NOTEBOOK_DATA_DIR` is the old name, still honoured.
    std::env::var_os(DATA_DIR_ENV)
        .or_else(|| std::env::var_os("NOTEBOOK_DATA_DIR"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .inspect(|p| {
            let _ = std::fs::create_dir_all(p);
        })
}

/// The directory holding `corpus.lance`, `tantivy_index`, `models/`, `encoders/` and
/// `app_state.sqlite`. Always absolute, independent of the working directory.
///
/// 1. `ALEXANDRIA_DATA_DIR`
/// 2. the directory pinned by [`init_data_dir`] (the app's per-user data dir in release builds)
/// 3. debug builds (`tauri dev`, `cargo test`, examples): the repo's `data/`
/// 4. release builds outside the app (e.g. `cargo run --release --example ingest_corpus`):
///    the same per-user directory the installed app uses
pub fn resolve_data_dir() -> PathBuf {
    if let Some(dir) = env_override() {
        return dir;
    }
    if let Some(dir) = DATA_DIR.get() {
        return dir.clone();
    }
    let dir = if cfg!(debug_assertions) { dev_data_dir() } else { platform_data_dir() };
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// `<repo>/data`. Only meaningful in a checkout, so only used by debug builds.
pub fn dev_data_dir() -> PathBuf {
    let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    manifest.parent().map(|p| p.join("data")).unwrap_or_else(|| manifest.join("data"))
}

/// Mirrors Tauri's `app_data_dir()` for the bundle identifier, for code running outside the app.
pub fn platform_data_dir() -> PathBuf {
    const IDENTIFIER: &str = "com.alexandria.app";
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let base = if cfg!(target_os = "macos") {
        home.map(|h| h.join("Library").join("Application Support"))
    } else if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| home.map(|h| h.join(".local").join("share")))
    };
    base.unwrap_or_else(std::env::temp_dir).join(IDENTIFIER)
}
