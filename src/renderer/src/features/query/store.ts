import { useMemo } from 'react'
import { chartSettingsToJson } from '../charts/settings'
import { create } from 'zustand'
import type { JsonValue } from '@shared/bson-serialize'
import { useSettingsStore } from '../settings/settings-store'
import {
  createQueryTabState,
  fromQueryTabSnapshot,
  toQueryTabSnapshot,
  type QueryTabDefaults,
  type QueryTabState
} from './state'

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
      const current = store.tabs[tabId] ?? createQueryTabState(tabDefaults())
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

/** New-tab defaults from Settings (page size, results view). */
function tabDefaults(): QueryTabDefaults {
  const query = useSettingsStore.getState().settings?.query
  return query ? { pageSize: query.pageSize, viewMode: query.defaultView } : {}
}

/** The state of one tab (Settings defaults until the tab's state is first written). */
export function useQueryTab(tabId: string): QueryTabState {
  const entry = useQueryStore((store) => store.tabs[tabId])
  const pageSize = useSettingsStore((store) => store.settings?.query.pageSize)
  const viewMode = useSettingsStore((store) => store.settings?.query.defaultView)
  // Shared, never mutated; rebuilt only when the defaults change.
  const fallback = useMemo(() => createQueryTabState({ pageSize, viewMode }), [pageSize, viewMode])
  return entry ?? fallback
}

export function getQueryTab(tabId: string): QueryTabState {
  return useQueryStore.getState().tabs[tabId] ?? createQueryTabState(tabDefaults())
}

export function updateQueryTab(
  tabId: string,
  reducer: (state: QueryTabState) => QueryTabState
): void {
  useQueryStore.getState().update(tabId, reducer)
}

/** The tab's query state as plain JSON for a session or a dragged tab (no results). */
export function toSnapshotState(tabId: string): JsonValue {
  const snapshot = toQueryTabSnapshot(getQueryTab(tabId))
  return { ...snapshot, fields: { ...snapshot.fields }, chart: chartSettingsToJson(snapshot.chart) }
}

/** Replaces the tab's query state with a (validated) snapshot. Nothing is run. */
export function restoreFromSnapshot(tabId: string, state: unknown): void {
  const restored = fromQueryTabSnapshot(state)
  useQueryStore.setState((store) => ({ tabs: { ...store.tabs, [tabId]: restored } }))
}
