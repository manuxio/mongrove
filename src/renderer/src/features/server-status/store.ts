import { create } from 'zustand'
import type { CurrentOpsFilter } from './current-ops'
import { EMPTY_OPS_FILTER } from './current-ops'
import type { Sample } from './metrics'

/** Auto-refresh choices in milliseconds (PROJECT.md §12); 0 is "paused". */
export const REFRESH_INTERVALS = [5000, 15000, 30000] as const
export type RefreshInterval = (typeof REFRESH_INTERVALS)[number]

/** What a server status tab keeps while another tab is shown (memory only). */
export interface ServerStatusTabState {
  interval: RefreshInterval
  paused: boolean
  /** Counters received so far, for the chart (last 15 minutes). */
  samples: Sample[]
  opsFilter: CurrentOpsFilter
  /** Also list idle connections and internal operations. */
  includeIdle: boolean
}

export const DEFAULT_SERVER_STATUS_STATE: ServerStatusTabState = {
  interval: 5000,
  paused: false,
  samples: [],
  opsFilter: { ...EMPTY_OPS_FILTER, minSecs: 0 },
  includeIdle: false
}

interface ServerStatusStore {
  tabs: Record<string, ServerStatusTabState>
  update: (tabId: string, reducer: (state: ServerStatusTabState) => ServerStatusTabState) => void
  removeTab: (tabId: string) => void
}

/** Per-tab state of the server status tabs, keyed by tab id. */
export const useServerStatusStore = create<ServerStatusStore>()((set) => ({
  tabs: {},
  update(tabId, reducer) {
    set((state) => ({
      tabs: { ...state.tabs, [tabId]: reducer(state.tabs[tabId] ?? DEFAULT_SERVER_STATUS_STATE) }
    }))
  },
  removeTab(tabId) {
    set((state) => {
      if (!(tabId in state.tabs)) return state
      const tabs = { ...state.tabs }
      delete tabs[tabId]
      return { tabs }
    })
  }
}))

export function useServerStatusTabState(tabId: string): ServerStatusTabState {
  return useServerStatusStore((s) => s.tabs[tabId] ?? DEFAULT_SERVER_STATUS_STATE)
}
