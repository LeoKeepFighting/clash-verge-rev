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
  const { verge } = useVerge()
  const { proxyView } = useProxiesData()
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
  const latestRef = useRef({ proxyView, timeout })
  latestRef.current = { proxyView, timeout }

  const runAllGroups = useCallback(() => {
    const view = latestRef.current.proxyView
    if (!view) return
    for (const group of view.groups) {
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
      if (members.length === 0) continue
      debugLog(
        `[AutoDelay] testing group ${group.name}: ${members.length} members`,
      )
      // Fire-and-forget: DelayManager owns concurrency, caching and the
      // settle notification; a failed round must not disturb the user.
      delayManager
        .checkListDelay(members, group.name, latestRef.current.timeout)
        .catch((error) => {
          debugLog(`[AutoDelay] group ${group.name} test failed`, error)
        })
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    if (isCoreDataPending) return
    if (!uid) return
    // A switch is in flight: wait for it to settle before testing.
    if (snapshot) return
    if (!proxyView) return
    if (lastRunUidRef.current === uid) return
    lastRunUidRef.current = uid
    runAllGroups()
  }, [enabled, isCoreDataPending, uid, snapshot, proxyView, runAllGroups])
}