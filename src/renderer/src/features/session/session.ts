/**
 * Session restore and continuous saving for this window (PROJECT.md §22). At start-up the
 * window's pending session (after a restart, or a window opened with dragged tabs) is
 * restored: tabs with their query fields, the active tab, and the connections reconnected.
 * Queries are not run. Afterwards the session is saved, debounced, on every change and at
 * once when the window goes away.
 */
import type { TabSnapshot, WindowSession } from '@shared/types/session'
import { useConnectionsStore } from '../connections/store'
import { useQueryStore } from '../query/store'
import { snapshotTab, useTabsStore } from '../tabs/store'
import { connectWithoutOffer } from './reconnect'
import { buildSession, planRestore, sessionKey } from './session-logic'

const SAVE_DELAY_MS = 500

/** session:load must be called once per window: shared by every `startSession` call. */
let loadPromise: Promise<WindowSession | null> | null = null
let restoreApplied = false

function loadOnce(): Promise<WindowSession | null> {
  loadPromise ??= window.api.session.load().catch(() => null)
  return loadPromise
}

async function savedConnectionIds(): Promise<Set<string> | null> {
  try {
    await useConnectionsStore.getState().init()
    return new Set(useConnectionsStore.getState().saved.map((c) => c.config.id))
  } catch {
    return null // unknown: no tab is dropped for a missing connection
  }
}

function currentSession(): WindowSession {
  const tabs = useTabsStore.getState()
  const snapshots = tabs.tabs
    .map((tab) => snapshotTab(tab.id))
    .filter((s): s is TabSnapshot => s !== null)
  return buildSession(snapshots, tabs.activeTabId, useConnectionsStore.getState().openOrder)
}

/** Restores the pending session, then keeps saving. Returns the stop function. */
export function startSession(): () => void {
  let stopped = false
  let ready = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastSaved = ''

  const saveNow = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (!ready) return
    const session = currentSession()
    const key = sessionKey(session)
    if (key === lastSaved) return
    lastSaved = key
    window.api.session.save(session).catch(() => {
      lastSaved = '' // retried on the next change
    })
  }

  const scheduleSave = (): void => {
    if (!ready || stopped) return
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(saveNow, SAVE_DELAY_MS)
  }

  void (async () => {
    const [session, savedIds] = await Promise.all([loadOnce(), savedConnectionIds()])
    if (stopped) return
    if (!restoreApplied) {
      restoreApplied = true
      const plan = planRestore(session, savedIds)
      if (plan.tabs.length > 0) {
        useTabsStore.getState().addSnapshots(plan.tabs, { activeTabId: plan.activeTabId })
      }
      // Tabs are already in place: a failed connection leaves them showing its error.
      for (const id of plan.connectIds) void connectWithoutOffer(id)
    }
    ready = true
    scheduleSave()
  })()

  const stopTabs = useTabsStore.subscribe(scheduleSave)
  const stopQuery = useQueryStore.subscribe(scheduleSave)
  const stopConnections = useConnectionsStore.subscribe((state, previous) => {
    if (state.openOrder !== previous.openOrder) scheduleSave()
  })
  window.addEventListener('pagehide', saveNow)
  window.addEventListener('beforeunload', saveNow)

  return () => {
    stopped = true
    if (timer !== null) clearTimeout(timer)
    stopTabs()
    stopQuery()
    stopConnections()
    window.removeEventListener('pagehide', saveNow)
    window.removeEventListener('beforeunload', saveNow)
  }
}
