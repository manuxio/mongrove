/**
 * The documents a tab's chart read, in memory only (never saved): kept per tab id so that
 * switching between Result and Chart, or between tabs, does not read them again.
 */
import { create } from 'zustand'
import type { OperationError } from '../query/state'
import type { FieldInfo } from './field-discovery'

export interface ChartData {
  /** Decoded documents (BSON classes preserved). */
  documents: unknown[]
  /** Fields projected; null = every field. */
  fields: string[] | null
  durationMs: number
}

export interface ChartRuntime {
  status: 'idle' | 'running' | 'done' | 'error' | 'cancelled'
  operationId: string | null
  error: OperationError | null
  startedAt?: number
  /** A refresh that keeps the chart on screen while it reads. */
  silent: boolean
  /** Identity of the data read: source, max documents and sort (`dataKey`). */
  dataKey: string | null
  data: ChartData | null
  /** Identity of the source the fields were discovered from. */
  sourceKey: string | null
  discovered: FieldInfo[] | null
}

export const IDLE_RUNTIME: ChartRuntime = {
  status: 'idle',
  operationId: null,
  error: null,
  silent: false,
  dataKey: null,
  data: null,
  sourceKey: null,
  discovered: null
}

interface ChartStore {
  tabs: Record<string, ChartRuntime>
  update: (tabId: string, reducer: (state: ChartRuntime) => ChartRuntime) => void
  removeTab: (tabId: string) => void
}

export const useChartStore = create<ChartStore>()((set) => ({
  tabs: {},
  update: (tabId, reducer) =>
    set((store) => {
      const current = store.tabs[tabId] ?? IDLE_RUNTIME
      const next = reducer(current)
      if (next === current) return store
      return { tabs: { ...store.tabs, [tabId]: next } }
    }),
  removeTab: (tabId) =>
    set((store) => {
      if (!(tabId in store.tabs)) return store
      const { [tabId]: _removed, ...rest } = store.tabs
      return { tabs: rest }
    })
}))

export function getChartRuntime(tabId: string): ChartRuntime {
  return useChartStore.getState().tabs[tabId] ?? IDLE_RUNTIME
}

export function useChartRuntime(tabId: string): ChartRuntime {
  return useChartStore((store) => store.tabs[tabId] ?? IDLE_RUNTIME)
}
