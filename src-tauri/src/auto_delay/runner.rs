//! App-lifetime background task that keeps mihomo delay history fresh.
//!
//! Lightweight mode never mounts the main window, so the former frontend hook
//! (use-auto-delay-on-activate) could not run; this task lives with the Verge
//! process instead. Rounds cover every interactable group once per profile per
//! session, again when the active profile changes, and periodically afterwards
//! (default every 5 minutes, `auto_delay_detection_interval_minutes`).

use std::{
    collections::HashSet,
    time::{Duration, Instant},
};

use anyhow::Result;
use clash_verge_logging::{Type, logging};
use tristr::alias::String;

use crate::{
    auto_delay::{
        fixed_to_restore, is_interactable_group, is_skippable_mode, resolve_interval_minutes,
        resolve_test_url, resolve_timeout_ms,
    },
    config::Config,
    core::handle::Handle,
};

/// Re-check gate, active subscription and proxy mode at this cadence.
const TICK: Duration = Duration::from_secs(10);

pub fn spawn() {
    tokio::spawn(async {
        let mut ran_uids: HashSet<String> = HashSet::new();
        let mut next_periodic: Option<Instant> = None;
        loop {
            tokio::time::sleep(TICK).await;

            let verge = Config::verge().await.data_arc();
            if verge.enable_auto_delay_detection != Some(true) {
                continue;
            }
            let Some(uid) = Config::profiles().await.data_arc().current.clone() else {
                continue;
            };
            // Core not ready (or restarting): get_base_config fails, retry next tick.
            let Ok(base) = Handle::mihomo().get_base_config().await else {
                continue;
            };
            if is_skippable_mode(&base.mode.to_string()) {
                continue;
            }

            let interval = Duration::from_secs(
                resolve_interval_minutes(verge.auto_delay_detection_interval_minutes) * 60,
            );
            let trigger = !ran_uids.contains(&uid);
            let periodic_due = next_periodic.is_some_and(|at| Instant::now() >= at);
            if !trigger && !periodic_due {
                continue;
            }

            let timeout_ms = resolve_timeout_ms(verge.default_latency_timeout);
            let default_test_url = verge.default_latency_test.clone();
            match run_full_round(timeout_ms, default_test_url.as_deref()).await {
                Ok(tested) => {
                    if trigger {
                        ran_uids.insert(uid);
                    }
                    next_periodic = Some(Instant::now() + interval);
                    if tested == 0 {
                        // Gate on, mode runnable, core ready, yet no group probed:
                        // all groups hidden or gone — make the silent round visible.
                        logging!(warn, Type::Core, "auto delay round tested 0 group(s)");
                    }
                    logging!(
                        info,
                        Type::Core,
                        "auto delay round finished: {} group(s) tested ({})",
                        tested,
                        if trigger {
                            "profile activated"
                        } else {
                            "periodic"
                        }
                    );
                }
                Err(e) => {
                    logging!(warn, Type::Core, "auto delay round failed: {e}");
                    if !trigger {
                        // Keep the periodic cadence alive even on failure so a
                        // restarting core is not hot-looped. A failed trigger
                        // round leaves the uid unmarked and retries next tick.
                        next_periodic = Some(Instant::now() + interval);
                    }
                }
            }
        }
    });
}

/// Test every interactable, non-hidden group once; returns groups probed OK.
async fn run_full_round(timeout_ms: u32, default_test_url: Option<&str>) -> Result<usize> {
    let proxies = Handle::mihomo().get_proxies().await?;
    let mut tested = 0;
    for (name, proxy) in &proxies.proxies {
        if proxy.hidden == Some(true) || !is_interactable_group(proxy.proxy_type.as_str()) {
            continue;
        }
        let url = resolve_test_url(proxy.test_url.as_deref(), default_test_url);
        // A group delay test clears the group's fixed (pinned) node; re-select
        // it afterwards so background rounds never disturb the user's choice.
        // Restore regardless of the test outcome: post-failure kernel state is
        // unknown, and the select is idempotent.
        let fixed = fixed_to_restore(proxy.fixed.as_deref());
        let delay = Handle::mihomo().delay_group(name, &url, timeout_ms).await;
        if let Some(fixed) = fixed {
            if let Err(e) = Handle::mihomo().select_node_for_group(name, &fixed).await {
                logging!(
                    warn,
                    Type::Core,
                    "auto delay: restore fixed node of group \"{name}\" failed: {e}"
                );
            }
        }
        match delay {
            Ok(_) => tested += 1,
            Err(e) => logging!(warn, Type::Core, "auto delay: group \"{name}\" failed: {e}"),
        }
    }
    Ok(tested)
}