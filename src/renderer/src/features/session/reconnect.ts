/**
 * Tabs of a disconnected connection, offered again on reconnect. Every window hands the
 * tabs it closes to main (shared by all windows); when the user connects from THIS window,
 * the remembered tabs are restored here, silently or after asking, per the setting
 * `reconnect.restoreTabs`.
 */
import { create } from 'zustand'
import type { TabSnapshot } from '@shared/types/session'
import { onConnectedHere, useConnectionsStore } from '../connections/store'
import type { ValidSnapshot } from '../tabs/snapshot'
import { useTabsStore } from '../tabs/store'
import {
  planRecentRestore,
  reconnectAction,
  recentTabsToRecord,
  restoreTabsMode
} from './recent-tabs'

export interface RestoreOffer {
  connectionId: string
  tabs: ValidSnapshot[]
  activeTabId: string | null
}

interface RestorePromptState {
  /** Offers waiting for an answer; the first one is shown. */
  queue: RestoreOffer[]
  push: (offer: RestoreOffer) => void
  shift: () => void
}

export const useRestorePromptStore = create<RestorePromptState>()((set) => ({
  queue: [],
  push: (offer) =>
    set((state) => ({
      queue: [...state.queue.filter((o) => o.connectionId !== offer.connectionId), offer]
    })),
  shift: () => set((state) => ({ queue: state.queue.slice(1) }))
}))

/** Hands the tabs of a connection being disconnected to main (for `startTabsConnectionSync`). */
export function rememberClosingTabs(
  connectionId: string,
  tabs: TabSnapshot[],
  activeTabId: string | null
): void {
  const record = recentTabsToRecord(tabs, activeTabId)
  if (record.tabs.length === 0) return
  window.api.session.addRecentTabs({ connectionId, ...record }).catch(() => {
    // Not remembered: the tabs are closed as before.
  })
}

/** Re-creates the offered tabs in this window and forgets the snapshot. */
export function restoreOffer(offer: RestoreOffer): void {
  if (offer.tabs.length > 0) {
    useTabsStore.getState().addSnapshots(offer.tabs, { activeTabId: offer.activeTabId })
  }
  window.api.session.clearRecentTabs(offer.connectionId).catch(() => {
    // Offered again next time; restoring twice only opens the tabs again.
  })
}

async function offerRecentTabs(connectionId: string): Promise<void> {
  const [entry, settings] = await Promise.all([
    window.api.session.recentTabs(connectionId).catch(() => null),
    window.api.settings.get().catch(() => null)
  ])
  const plan = planRecentRestore(connectionId, entry)
  const action = reconnectAction(restoreTabsMode(settings), plan.tabs.length)
  const offer: RestoreOffer = { connectionId, ...plan }
  if (action === 'restore') restoreOffer(offer)
  else if (action === 'ask') useRestorePromptStore.getState().push(offer)
}

/** Connects without offering remembered tabs (session restore). */
export function connectWithoutOffer(id: string): Promise<void> {
  return useConnectionsStore.getState().connect(id, { silent: true })
}

/**
 * Offers the remembered tabs of a connection opened from this window's UI (tree, connection
 * manager). Status events, which every window receives, do not trigger it. Returns the
 * function that stops listening.
 */
export function installReconnectOffer(): () => void {
  return onConnectedHere((id) => {
    void offerRecentTabs(id)
  })
}
