//! Background delay-detection policy helpers (pure logic, no Tauri deps).

mod runner;

pub use runner::spawn;

pub const DEFAULT_INTERVAL_MINUTES: u64 = 5;
pub const DEFAULT_TEST_URL: &str = "http://cp.cloudflare.com/generate_204";
pub const DEFAULT_TIMEOUT_MS: u32 = 10_000;
/// Ceiling for `auto_delay_detection_interval_minutes` (1 year, in minutes).
/// Caps the user-editable config so `minutes * 60` and `Instant + Duration`
/// cannot overflow on a pathological verge.yaml and kill the background task.
pub const MAX_INTERVAL_MINUTES: u64 = 24 * 60 * 365;

pub fn resolve_interval_minutes(raw: Option<u64>) -> u64 {
    match raw {
        Some(v) if v > 0 => v.min(MAX_INTERVAL_MINUTES),
        _ => DEFAULT_INTERVAL_MINUTES,
    }
}

pub fn is_interactable_group(proxy_type: &str) -> bool {
    matches!(proxy_type, "Selector" | "URLTest" | "Fallback" | "LoadBalance")
}

pub fn resolve_test_url(group_test_url: Option<&str>, default_test_url: Option<&str>) -> String {
    for cand in [group_test_url, default_test_url] {
        if let Some(u) = cand.map(str::trim).filter(|u| !u.is_empty()) {
            return u.to_string();
        }
    }
    DEFAULT_TEST_URL.to_string()
}

pub fn resolve_timeout_ms(raw: Option<i16>) -> u32 {
    raw.filter(|v| *v > 0).map_or(DEFAULT_TIMEOUT_MS, |v| v as u32)
}

pub fn is_skippable_mode(mode: &str) -> bool {
    mode == "direct"
}

/// A group's fixed (pinned/selected) node that must be re-selected after a
/// delay round clears it, mirroring tauri-plugin-mihomo's keep_fixed pattern.
/// Whitespace-only values are skipped; exact names pass through unchanged.
pub fn fixed_to_restore(fixed: Option<&str>) -> Option<String> {
    fixed
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interval_defaults_and_floor() {
        assert_eq!(resolve_interval_minutes(None), 5);
        assert_eq!(resolve_interval_minutes(Some(0)), 5);
        assert_eq!(resolve_interval_minutes(Some(3)), 3);
        assert_eq!(resolve_interval_minutes(Some(60)), 60);
    }

    #[test]
    fn interval_is_capped_against_overflow() {
        // 病态 verge.yaml 值不得透传:minutes*60 与 Instant+Duration 都会溢出
        assert_eq!(resolve_interval_minutes(Some(u64::MAX)), 525_600);
        assert_eq!(resolve_interval_minutes(Some(525_600)), 525_600);
        assert_eq!(resolve_interval_minutes(Some(525_601)), 525_600);
        assert_eq!(resolve_interval_minutes(Some(10 * 365 * 24 * 60)), 525_600);
    }

    #[test]
    fn interactable_group_types() {
        assert!(is_interactable_group("Selector"));
        assert!(is_interactable_group("URLTest"));
        assert!(is_interactable_group("Fallback"));
        assert!(is_interactable_group("LoadBalance"));
        assert!(!is_interactable_group("Direct"));
        assert!(!is_interactable_group("Strict"));
        assert!(!is_interactable_group("Compatibility"));
    }

    #[test]
    fn test_url_resolution() {
        let d = Some("http://default.example/generate_204");
        assert_eq!(resolve_test_url(Some("http://g.example/x"), d), "http://g.example/x");
        assert_eq!(resolve_test_url(None, d), "http://default.example/generate_204");
        assert_eq!(resolve_test_url(Some("  "), d), "http://default.example/generate_204");
        // Both absent → kernel-convention default
        assert_eq!(resolve_test_url(None, None), "http://cp.cloudflare.com/generate_204");
        assert_eq!(resolve_test_url(Some(""), None), "http://cp.cloudflare.com/generate_204");
    }

    #[test]
    fn timeout_resolution() {
        assert_eq!(resolve_timeout_ms(None), 10000);
        assert_eq!(resolve_timeout_ms(Some(0)), 10000);
        assert_eq!(resolve_timeout_ms(Some(-1)), 10000);
        assert_eq!(resolve_timeout_ms(Some(3000)), 3000);
    }

    #[test]
    fn direct_mode_skipped() {
        assert!(is_skippable_mode("direct"));
        assert!(!is_skippable_mode("rule"));
        assert!(!is_skippable_mode("global"));
    }

    #[test]
    fn fixed_to_restore_filters_empty() {
        assert_eq!(fixed_to_restore(None), None);
        assert_eq!(fixed_to_restore(Some("")), None);
        assert_eq!(fixed_to_restore(Some("   ")), None);
        // Exact node names pass through unchanged (kernel select needs an exact match)
        assert_eq!(fixed_to_restore(Some(" 🇯🇵 node ")), Some(" 🇯🇵 node ".to_string()));
    }
}