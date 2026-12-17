import { useMemo } from 'react'
import { create } from 'zustand'
import type { JsonValue } from '@shared/bson-serialize'
import { chartSettingsToJson } from '../charts/settings'
import { useSettingsStore } from '../settings/settings-store'
import {
  createAggregationTabState,
  fromAggregationTabSnapshot,
  toAggregationTabSnapshot,
  type AggregationTabDefaults,
  type AggregationTabState
} from './state'

/**
 * Per-tab aggregation editor state, keyed by tab id, so switching tabs keeps the pipeline,
 * previews and results. `removeTab` drops a closed tab's state.
 */
interface AggregationStore {
  tabs: Record<string, AggregationTabState>
  update: (tabId: string, reducer: (state: AggregationTabState) => AggregationTabState) => void
  removeTab: (tabId: string) => void
}

function tabDefaults(): AggregationTabDefaults {
  const query = useSettingsStore.getState().settings?.query
  return query ? { pageSize: query.pageSize, viewMode: query.defaultView } : {}
}

export const useAggregationStore = create<AggregationStore>()((set) => ({
  tabs: {},
  update: (tabId, reducer) =>
    set((store) => {
      const current = store.tabs[tabId] ?? createAggregationTabState(tabDefaults())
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

export function useAggregationTab(tabId: string): AggregationTabState {
  const entry = useAggregationStore((store) => store.tabs[tabId])
  const pageSize = useSettingsStore((store) => store.settings?.query.pageSize)
  const viewMode = useSettingsStore((store) => store.settings?.query.defaultView)
  const fallback = useMemo(
    () => createAggregationTabState({ pageSize, viewMode }),
    [pageSize, viewMode]
  )
  return entry ?? fallback
}

export function getAggregationTab(tabId: string): AggregationTabState {
  return useAggregationStore.getState().tabs[tabId] ?? createAggregationTabState(tabDefaults())
}

export function updateAggregationTab(
  tabId: string,
  reducer: (state: AggregationTabState) => AggregationTabState
): void {
  useAggregationStore.getState().update(tabId, reducer)
}

/** The tab's pipeline and choices as plain JSON (session restore, dragged tabs). */
export function toAggregationSnapshotState(tabId: string): JsonValue {
  const snapshot = toAggregationTabSnapshot(getAggregationTab(tabId))
  return {
    ...snapshot,
    options: { ...snapshot.options },
    stages: snapshot.stages.map((stage) => ({ ...stage })),
    chart: chartSettingsToJson(snapshot.chart)
  }
}

/** Replaces the tab's state with a (validated) snapshot. Nothing is run. */
export function restoreAggregationSnapshot(tabId: string, state: unknown): void {
  const restored = fromAggregationTabSnapshot(state)
  useAggregationStore.setState((store) => ({ tabs: { ...store.tabs, [tabId]: restored } }))
}
