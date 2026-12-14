import { create } from 'zustand'
import { createQueryTabState, type QueryTabState } from './state'

/**
 * Per-tab query state, keyed by tab id, so switching tabs keeps fields, results, page and
 * view mode. Call `removeTab` when a tab is closed.
 */
interface QueryStore {
  tabs: Record<string, QueryTabState>
  /** Applies a reducer to a tab's state (created on first use). */
  update: (tabId: string, reducer: (state: QueryTabState) => QueryTabState) => void
  removeTab: (tabId: string) => void
}

export const useQueryStore = create<QueryStore>()((set) => ({
  tabs: {},
  update: (tabId, reducer) =>
    set((store) => {
      const current = store.tabs[tabId] ?? createQueryTabState()
      const next = reducer(current)
      if (next === current && store.tabs[tabId]) return store
      return { tabs: { ...store.tabs, [tabId]: next } }
    }),
  removeTab: (tabId) =>
    set((store) => {
      if (!(tabId in store.tabs)) return store
      const { [tabId]: _removed, ...rest } = store.tabs
      return { tabs: rest }
    })
}))

/** Shared state for tabs that have no entry yet (never mutated). */
const DEFAULT_TAB_STATE: QueryTabState = createQueryTabState()

/** The state of one tab. */
export function useQueryTab(tabId: string): QueryTabState {
  return useQueryStore((store) => store.tabs[tabId] ?? DEFAULT_TAB_STATE)
}

export function getQueryTab(tabId: string): QueryTabState {
  return useQueryStore.getState().tabs[tabId] ?? DEFAULT_TAB_STATE
}

export function updateQueryTab(
  tabId: string,
  reducer: (state: QueryTabState) => QueryTabState
): void {
  useQueryStore.getState().update(tabId, reducer)
}
