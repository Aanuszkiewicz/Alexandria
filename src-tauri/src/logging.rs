//! A small log file, and the problem report built from it.
//!
//! Nothing is ever sent: the report is text shown to the user, who decides what to do with it.
//! Logs hold what the app did, never questions, answers, notes or document text. Keep it that way
//! when adding log lines.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_BYTES: u64 = 1_000_000;
const REPORT_LOG_LINES: usize = 150;

struct FileLogger {
    file: Mutex<Option<std::fs::File>>,
}

static LOGGER: OnceLock<FileLogger> = OnceLock::new();

pub fn log_path() -> PathBuf {
    crate::storage::resolve_data_dir().join("logs").join("alexandria.log")
}

/// Start logging to `<data dir>/logs/alexandria.log` (one older file is kept) and record panics.
/// Call once the data directory is settled.
pub fn init() {
    let path = log_path();
    let logger = LOGGER.get_or_init(|| FileLogger { file: Mutex::new(open(&path)) });
    if log::set_logger(logger).is_err() {
        return;
    }
    log::set_max_level(log::LevelFilter::Info);
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let msg = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_default();
        let at = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        log::error!("[Panic] {} at {}", panic_summary(&msg), at);
        default_hook(info);
    }));
    log::info!("[App] Alexandria {} started", env!("CARGO_PKG_VERSION"));
}

/// Some panic messages quote the text being processed in backticks (older Rust versions do when
/// slicing inside a character), and that can be the user's. Keep only what comes before it.
fn panic_summary(msg: &str) -> String {
    clip(msg.split('`').next().unwrap_or_default(), 200)
}

/// At most `max` characters, on one line.
pub fn clip(s: &str, max: usize) -> String {
    s.chars().take(max).map(|c| if c.is_control() { ' ' } else { c }).collect()
}

fn open(path: &Path) -> Option<std::fs::File> {
    std::fs::create_dir_all(path.parent()?).ok()?;
    if std::fs::metadata(path).map(|m| m.len() > MAX_LOG_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(path, path.with_extension("old.log"));
    }
    std::fs::OpenOptions::new().create(true).append(true).open(path).ok()
}

impl log::Log for FileLogger {
    fn enabled(&self, meta: &log::Metadata) -> bool {
        // Libraries log their own internals, possibly with content: only their errors are kept.
        meta.level() <= if meta.target().starts_with("alexandria") { log::Level::Info } else { log::Level::Error }
    }

    fn log(&self, record: &log::Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let line = format!("{} {:5} {}\n", timestamp(SystemTime::now()), record.level(), clip(&record.args().to_string(), 600));
        if cfg!(debug_assertions) {
            eprint!("{}", line);
        }
        if let Some(f) = self.file.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
            let _ = f.write_all(line.as_bytes());
        }
    }

    fn flush(&self) {}
}

/// UTC, `2026-12-30 21:05:09Z`.
fn timestamp(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let (days, s) = ((secs / 86_400) as i64, secs % 86_400);
    // Days since 1970 to a calendar date (Howard Hinnant's civil_from_days).
    let z = days + 719_468;
    let era = z / 146_097;
    let doe = z % 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}Z", year, month, day, s / 3600, s / 60 % 60, s % 60)
}

fn tail(path: &Path, lines: usize, keep: impl Fn(&str) -> bool) -> String {
    let text = std::fs::read(path).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let all: Vec<&str> = text.lines().filter(|l| keep(l)).collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

/// The home folder's path contains the user's account name.
fn hide_home(text: &str) -> String {
    match std::env::var("HOME") {
        Ok(home) if home.len() > 1 => text.replace(&home, "~"),
        _ => text.to_string(),
    }
}

/// Everything useful for diagnosing a problem, as plain text.
pub fn report() -> String {
    let engine = crate::sidecar::engine_status();
    let hw = crate::profiler::probe_system_profile().ok();
    let os = std::process::Command::new("sw_vers").arg("-productVersion").output();
    let os = os.map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    let library = crate::library::active();
    let encoders = crate::retrieval::encoders::is_installed(&crate::retrieval::encoders::EMBEDDER)
        && crate::retrieval::encoders::is_installed(&crate::retrieval::encoders::RERANKER);
    let engine_log = crate::storage::resolve_data_dir().join("llama-server.log");
    let text = format!(
        "Alexandria {} ({} build)\nmacOS {} on {}, {} GB memory, {:.1} GB available\nModel: {} ({}{})\nLibrary: {}\nSearch by meaning: {}\nFree disk: {} GB\n\n--- App log ---\n{}\n\n--- Model engine errors ---\n{}\n",
        env!("CARGO_PKG_VERSION"),
        if cfg!(debug_assertions) { "debug" } else { "release" },
        os,
        hw.as_ref().map(|h| h.chip_name.as_str()).unwrap_or("unknown chip"),
        hw.as_ref().map(|h| h.total_ram_gb.round()).unwrap_or(0.0),
        hw.as_ref().map(|h| h.available_ram_gb).unwrap_or(0.0),
        engine.model_name.as_deref().unwrap_or("none"),
        engine.state,
        engine.error.as_deref().map(|e| format!(": {}", e)).unwrap_or_default(),
        library.map(|l| format!("{} ({} passages)", l.id, l.index.num_docs())).unwrap_or_else(|| "none".into()),
        if encoders { "installed" } else { "not installed" },
        crate::library::free_disk_bytes(&crate::storage::resolve_data_dir()).unwrap_or(0) / 1_000_000_000,
        tail(&log_path(), REPORT_LOG_LINES, |_| true),
        tail(&engine_log, 20, |l| {
            let l = l.to_lowercase();
            l.contains("error") || l.contains("failed") || l.contains("abort")
        }),
    );
    hide_home(&text)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn timestamps_are_calendar_dates() {
        assert_eq!(timestamp(UNIX_EPOCH), "1970-01-01 00:00:00Z");
        assert_eq!(timestamp(UNIX_EPOCH + Duration::from_secs(951_782_400)), "2000-02-29 00:00:00Z");
        assert_eq!(timestamp(UNIX_EPOCH + Duration::from_secs(1_798_675_199)), "2026-12-30 23:59:59Z");
    }

    #[test]
    fn panic_messages_dont_leak_user_text() {
        let msg = "byte index 1 is not a char boundary; it is inside 'é' of `é secret diary`";
        assert_eq!(panic_summary(msg), "byte index 1 is not a char boundary; it is inside 'é' of ");
    }

    #[test]
    fn reports_hide_the_account_name() {
        let home = std::env::var("HOME").unwrap();
        assert_eq!(hide_home(&format!("{}/x", home)), "~/x");
    }
}
