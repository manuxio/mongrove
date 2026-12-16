import { create } from 'zustand'
import type { JsonValue } from '@shared/bson-serialize'
import { useSettingsStore } from '../settings/settings-store'
import {
  createGridFsTabState,
  fromGridFsTabSnapshot,
  toGridFsTabSnapshot,
  type GridFsTabState
} from './state'

/**
 * Per-tab GridFS state, keyed by tab id, so switching tabs keeps the search, sort, page and
 * selection. The file list itself is loaded by the tab view.
 */
interface GridFsStore {
  tabs: Record<string, GridFsTabState>
  update: (tabId: string, reducer: (state: GridFsTabState) => GridFsTabState) => void
  removeTab: (tabId: string) => void
}

/** A new tab's state, with the page size of Settings. */
function newTabState(): GridFsTabState {
  const pageSize = useSettingsStore.getState().settings?.query.pageSize
  return createGridFsTabState(pageSize)
}

export const useGridFsStore = create<GridFsStore>()((set) => ({
  tabs: {},
  update: (tabId, reducer) =>
    set((store) => {
      const current = store.tabs[tabId] ?? newTabState()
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

const FALLBACK = createGridFsTabState()

/** The state of one tab (created when the tab opens or is restored). */
export function useGridFsTab(tabId: string): GridFsTabState {
  return useGridFsStore((store) => store.tabs[tabId] ?? FALLBACK)
}

/** Creates the state of a new tab (Settings page size). */
export function initGridFsTab(tabId: string): void {
  useGridFsStore.getState().update(tabId, (s) => s)
}

export function updateGridFsTab(
  tabId: string,
  reducer: (state: GridFsTabState) => GridFsTabState
): void {
  useGridFsStore.getState().update(tabId, reducer)
}

/** The search, sort and page size as plain JSON (session restore, dragged tabs). */
export function toGridFsSnapshotState(tabId: string): JsonValue {
  return toGridFsTabSnapshot(useGridFsStore.getState().tabs[tabId] ?? newTabState())
}

/** Replaces the tab's state with a (validated) snapshot. */
export function restoreGridFsSnapshot(tabId: string, state: unknown): void {
  const restored = fromGridFsTabSnapshot(state)
  useGridFsStore.setState((store) => ({ tabs: { ...store.tabs, [tabId]: restored } }))
}
