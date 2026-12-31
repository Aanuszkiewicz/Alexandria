//! "Update available": compares this version with the newest app release on GitHub.
//!
//! The request carries nothing about the user or this installation. App releases are tagged
//! `v1.2.3`; other tags (libraries) are ignored.

use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

const RELEASES_URL: &str = "https://api.github.com/repos/Aanuszkiewicz/Alexandria/releases?per_page=50";
/// "off" turns the daily check off.
const ENABLED_KEY: &str = "update_check";
const CHECKED_AT_KEY: &str = "update_checked_at";
const LATEST_KEY: &str = "update_latest";
const DAY_SECS: u64 = 86_400;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Update {
    pub version: String,
    pub url: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// `v1.2.3` or `1.2.3`; anything else isn't an app version.
fn parse(version: &str) -> Option<(u64, u64, u64)> {
    let mut parts = version.strip_prefix('v').unwrap_or(version).split('.').map(|p| p.parse().ok());
    let v = (parts.next()??, parts.next()??, parts.next()??);
    parts.next().is_none().then_some(v)
}

fn newest(releases: Vec<Release>) -> Option<Update> {
    releases
        .into_iter()
        .filter(|r| !r.draft && !r.prerelease && r.tag_name.starts_with('v'))
        .filter_map(|r| parse(&r.tag_name).map(|v| (v, r)))
        .max_by_key(|(v, _)| *v)
        .map(|(_, r)| Update { version: r.tag_name.trim_start_matches('v').into(), url: r.html_url })
}

fn if_newer(update: Option<Update>, current: &str) -> Option<Update> {
    update.filter(|u| parse(&u.version) > parse(current))
}

async fn fetch() -> Result<Option<Update>, String> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(10)).build().map_err(|e| e.to_string())?;
    let res = client
        .get(RELEASES_URL)
        .header("User-Agent", "Alexandria") // GitHub refuses requests without one
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Couldn't reach GitHub. Check your connection.".to_string())?;
    if !res.status().is_success() {
        return Err(format!("GitHub answered with an error ({}).", res.status()));
    }
    Ok(newest(res.json().await.map_err(|e| e.to_string())?))
}

pub async fn check(force: bool) -> Result<Option<Update>, String> {
    let store = crate::get_state_store();
    let setting = |k: &str| store.get_setting(k).ok().flatten();
    if !force && setting(ENABLED_KEY).as_deref() == Some("off") {
        return Ok(None);
    }
    let current = env!("CARGO_PKG_VERSION");
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let checked: u64 = setting(CHECKED_AT_KEY).and_then(|s| s.parse().ok()).unwrap_or(0);
    if !force && now >= checked && now - checked < DAY_SECS {
        let known = setting(LATEST_KEY).and_then(|s| serde_json::from_str(&s).ok());
        return Ok(if_newer(known, current));
    }
    let latest = fetch().await?;
    let _ = store.set_setting(LATEST_KEY, &latest.as_ref().and_then(|u| serde_json::to_string(u).ok()).unwrap_or_default());
    let _ = store.set_setting(CHECKED_AT_KEY, &now.to_string());
    Ok(if_newer(latest, current))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str, draft: bool, prerelease: bool) -> Release {
        Release { tag_name: tag.into(), html_url: format!("https://example.test/{}", tag), draft, prerelease }
    }

    #[test]
    fn finds_the_newest_app_release_and_ignores_the_rest() {
        let found = newest(vec![
            release("library-vital-en-v1", false, false),
            release("v0.9.0", false, false),
            release("v0.10.0", false, false),
            release("v0.11.0", false, true),
            release("v2.0.0", true, false),
            release("v1.x", false, false),
        ]);
        assert_eq!(found.unwrap().version, "0.10.0");
        assert_eq!(newest(vec![release("library-vital-en-v1", false, false)]), None);
    }

    /// Asks the real GitHub: `cargo test --lib updates -- --ignored`
    #[tokio::test]
    #[ignore]
    async fn github_answers() {
        println!("newest app release: {:?}", fetch().await.unwrap());
    }

    #[test]
    fn only_newer_versions_are_offered() {
        let u = |v: &str| Some(Update { version: v.into(), url: String::new() });
        assert!(if_newer(u("0.2.0"), "0.1.9").is_some());
        assert!(if_newer(u("0.1.9"), "0.1.9").is_none());
        assert!(if_newer(u("0.1.0"), "0.1.9").is_none());
    }
}
