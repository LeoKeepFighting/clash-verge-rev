import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

import { useProfiles } from '@/hooks/use-profiles'
import { PRESET_PROXY_NAMES } from '@/hooks/use-proxy-delay-state'
import { useVerge } from '@/hooks/use-verge'
import {
  useCoreDataStatus,
  useProxiesData,
} from '@/providers/app-data-context'
import delayManager from '@/services/delay'
import {
  getProfileSwitch,
  subscribeProfileSwitch,
} from '@/services/profiles'
import {
  isInteractableMember,
  isIdleChain,
  resolveMember,
  type InteractableProxyMember,
} from '@/types/proxy-view'
import { debugLog } from '@/utils/debug'

/**
 * Runs one delay-test round over every group of the active profile when the
 * core becomes ready at startup and when a profile switch settles, so the
 * home card and the proxy page show latency numbers without a manual check.
 * Gated by `enable_auto_delay_detection`; results are written only through
 * DelayManager, which owns caching, concurrency and notifications.
 */
export const useAutoDelayOnActivate = (): void => {
  // active=false: the data is needed, the 15s refetch poll is not. Registering
  // a consumer from the root layout would rebuild the proxy view every 15s
  // for the whole session.
  const { proxyView } = useProxiesData(false)
  const { verge } = useVerge()
  const { isCoreDataPending } = useCoreDataStatus()
  const { current } = useProfiles()
  const snapshot = useSyncExternalStore(
    subscribeProfileSwitch,
    getProfileSwitch,
  )

  const enabled = verge?.enable_auto_delay_detection === true
  const uid = current?.uid ?? null
  const timeout = verge?.default_latency_timeout || 10000

  // One round per activated profile per session; re-renders and repeated
  // events must not start a second burst for the same subscription.
  const lastRunUidRef = useRef<string | null>(null)
  // The proxy view present when a switch began. A round triggered at settle
  // must not measure this (stale) view; it waits for the refreshed one.
  const switchViewRef = useRef<{ view: unknown } | null>(null)
  const latestRef = useRef({
    proxyView,
    timeout,
    defaultLatencyTest: verge?.default_latency_test ?? '',
  })
  latestRef.current = {
    proxyView,
    timeout,
    defaultLatencyTest: verge?.default_latency_test ?? '',
  }

  const runAllGroups = useCallback(() => {
    const view = latestRef.current.proxyView
    if (!view) return
    const groups = view.groups
    // One group's batch at a time: DelayManager caps a batch at 10 workers,
    // so launching every group at once would fan out group-count × 10 probes
    // against the core and its proxies. Chaining keeps the trigger
    // fire-and-forget while bounding the load like the manual per-group path.
    const runNext = (index: number) => {
      if (index >= groups.length) return
      const group = groups[index]
      const members: InteractableProxyMember[] = []
      for (const member of group.members) {
        let resolved
        try {
          resolved = resolveMember(view, member)
        } catch {
          // A group ref missing from the view is a stale snapshot; skip it.
          continue
        }
        if (
          isInteractableMember(resolved) &&
          !isIdleChain(resolved) &&
          !PRESET_PROXY_NAMES.includes(resolved.ref.name)
        ) {
          members.push(resolved)
        }
      }
      if (members.length > 0) {
        // Honor the subscription's own test URL, else the user's default;
        // setUrl rejects invalid values and keeps the existing entry.
        const url = group.testUrl || latestRef.current.defaultLatencyTest
        if (url) delayManager.setUrl(group.name, url)
        debugLog(
          `[AutoDelay] testing group ${group.name}: ${members.length} members`,
        )
        delayManager
          .checkListDelay(members, group.name, latestRef.current.timeout)
          .catch((error) => {
            debugLog(`[AutoDelay] group ${group.name} test failed`, error)
          })
          .finally(() => runNext(index + 1))
        return
      }
      runNext(index + 1)
    }
    runNext(0)
  }, [])

  useEffect(() => {
    if (!enabled) return
    if (isCoreDataPending) return
    if (!uid) return
    if (!proxyView) return
    if (snapshot) {
      // A switch is in flight: remember the view a round must not run against.
      if (switchViewRef.current === null) {
        switchViewRef.current = { view: proxyView }
      }
      return
    }
    if (lastRunUidRef.current === uid) {
      switchViewRef.current = null
      return
    }
    if (switchViewRef.current !== null) {
      // Settled, but the view is unchanged since the switch began, so it is
      // still the pre-switch view: defer the round instead of measuring
      // stale data (or double-bursting a round still in flight).
      if (proxyView === switchViewRef.current.view) return
      switchViewRef.current = null
    }
    lastRunUidRef.current = uid
    runAllGroups()
  }, [enabled, isCoreDataPending, uid, snapshot, proxyView, runAllGroups])
}