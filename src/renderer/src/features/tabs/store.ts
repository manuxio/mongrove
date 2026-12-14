import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'
import { useConnectionsStore } from '../connections/store'
import {
  addTab,
  closeTabById,
  cycleTabId,
  disconnectedConnections,
  moveTabIndex,
  removeTabs,
  setTabReadOnly
} from './tabs-logic'
import type { QueryTab, Tab } from './types'

export interface TabsState {
  tabs: Tab[]
  activeTabId: string | null
  /**
   * Opens a new query tab on a collection and activates it. Always a new tab: several tabs
   * on the same collection are allowed. `readOnly` starts from the connection's
   * "open read-only" default. Returns the new tab id.
   */
  openQueryTab: (ref: CollectionRef) => string
  closeTab: (id: string) => void
  /** Closes every tab of a connection (used when it is disconnected). */
  closeConnectionTabs: (connectionId: string) => void
  activateTab: (id: string) => void
  /** Activates the tab `step` positions away (wrapping): +1 next, -1 previous. */
  cycleTabs: (step: number) => void
  moveTab: (fromIndex: number, toIndex: number) => void
  setReadOnly: (id: string, readOnly: boolean) => void
}

function newTabId(): string {
  return `tab-${crypto.randomUUID()}`
}

export const useTabsStore = create<TabsState>()((set, get) => ({
  tabs: [],
  activeTabId: null,

  openQueryTab(ref) {
    const saved = useConnectionsStore.getState().saved.find((c) => c.config.id === ref.connectionId)
    const tab: QueryTab = {
      id: newTabId(),
      kind: 'query',
      connectionId: ref.connectionId,
      database: ref.database,
      collection: ref.collection,
      readOnly: saved?.config.appearance.readOnlyByDefault ?? false
    }
    set((state) => addTab(state, tab))
    return tab.id
  },

  closeTab(id) {
    set((state) => closeTabById(state, id))
  },

  closeConnectionTabs(connectionId) {
    set((state) => removeTabs(state, (t) => t.connectionId === connectionId))
  },

  activateTab(id) {
    if (get().tabs.some((t) => t.id === id)) set({ activeTabId: id })
  },

  cycleTabs(step) {
    const id = cycleTabId(get(), step)
    if (id) set({ activeTabId: id })
  },

  moveTab(fromIndex, toIndex) {
    set((state) => {
      const tabs = moveTabIndex(state.tabs, fromIndex, toIndex)
      return tabs === state.tabs ? state : { tabs }
    })
  },

  setReadOnly(id, readOnly) {
    set((state) => ({ tabs: setTabReadOnly(state.tabs, id, readOnly) }))
  }
}))

/** The active tab, or null. */
export function useActiveTab(): Tab | null {
  return useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null)
}

/**
 * Closes the tabs of a connection when it goes from live to disconnected. Call once at
 * start-up; returns the unsubscribe function.
 */
export function startTabsConnectionSync(): () => void {
  let previous = useConnectionsStore.getState().statuses
  return useConnectionsStore.subscribe((state) => {
    if (state.statuses === previous) return
    const closed = disconnectedConnections(previous, state.statuses)
    previous = state.statuses
    for (const id of closed) useTabsStore.getState().closeConnectionTabs(id)
  })
}
