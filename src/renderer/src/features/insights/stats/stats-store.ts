import { useCallback, useEffect } from 'react'
import { create } from 'zustand'
import type { CollectionStats, DatabaseStats } from '@shared/types/stats'
import { toErrorInfo, type ErrorInfo } from '../../explorer/errors'

export type StatsData = DatabaseStats | CollectionStats

export type StatsLoad<T extends StatsData = StatsData> =
  | { state: 'loading'; previous: T | null }
  | { state: 'ready'; data: T }
  | { state: 'error'; error: ErrorInfo; previous: T | null }

interface StatsStore {
  tabs: Record<string, StatsLoad>
  /** Request generation per tab: late answers of an older request are dropped. */
  generations: Record<string, number>
  set: (tabId: string, load: StatsLoad) => void
  remove: (tabId: string) => void
}

/**
 * The last reading of each statistics tab (memory only). It survives switching tabs, so
 * coming back to a tab does not run the commands again; only Refresh does.
 */
export const useStatsStore = create<StatsStore>()((set) => ({
  tabs: {},
  generations: {},
  set(tabId, load) {
    set((state) => ({ tabs: { ...state.tabs, [tabId]: load } }))
  },
  remove(tabId) {
    set((state) => {
      if (!(tabId in state.tabs)) return state
      const tabs = { ...state.tabs }
      delete tabs[tabId]
      return { tabs }
    })
  }
}))

function previousOf<T extends StatsData>(load: StatsLoad<T> | undefined): T | null {
  if (!load) return null
  return load.state === 'ready' ? load.data : load.previous
}

/** Reads the statistics with `read` and stores them for the tab. */
export async function loadStats<T extends StatsData>(
  tabId: string,
  read: () => Promise<T>
): Promise<void> {
  const store = useStatsStore.getState()
  const generation = (store.generations[tabId] ?? 0) + 1
  useStatsStore.setState((state) => ({
    generations: { ...state.generations, [tabId]: generation }
  }))
  const previous = previousOf(store.tabs[tabId] as StatsLoad<T> | undefined)
  store.set(tabId, { state: 'loading', previous })
  const current = (): boolean =>
    useStatsStore.getState().generations[tabId] === generation &&
    tabId in useStatsStore.getState().tabs
  try {
    const data = await read()
    if (current()) useStatsStore.getState().set(tabId, { state: 'ready', data })
  } catch (error) {
    if (current()) {
      useStatsStore.getState().set(tabId, { state: 'error', error: toErrorInfo(error), previous })
    }
  }
}

/**
 * The statistics of a tab: read once when the tab is first shown (opening the view is the
 * user's request), then only on `refresh`.
 */
export function useStats<T extends StatsData>(
  tabId: string,
  read: () => Promise<T>
): { load: StatsLoad<T>; refresh: () => void } {
  const load = useStatsStore((s) => s.tabs[tabId]) as StatsLoad<T> | undefined
  const refresh = useCallback(() => void loadStats(tabId, read), [tabId, read])
  useEffect(() => {
    if (!useStatsStore.getState().tabs[tabId]) void loadStats(tabId, read)
  }, [tabId, read])
  return { load: load ?? { state: 'loading', previous: null }, refresh }
}
