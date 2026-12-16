import { create } from 'zustand'
import type { JsonValue } from '@shared/bson-serialize'
import {
  createShellTabState,
  fromShellTabSnapshot,
  toShellTabSnapshot,
  type ShellTabState
} from './state'

/**
 * Per-tab SmartShell state, keyed by tab id, so switching tabs keeps the editor text, the
 * console and the results. The session itself lives in main; `actions.ts` drives it.
 */
interface ShellStore {
  tabs: Record<string, ShellTabState>
  update: (tabId: string, reducer: (state: ShellTabState) => ShellTabState) => void
  removeTab: (tabId: string) => void
}

const EMPTY = createShellTabState()

export const useShellStore = create<ShellStore>()((set) => ({
  tabs: {},
  update: (tabId, reducer) =>
    set((store) => {
      const current = store.tabs[tabId] ?? createShellTabState()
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

export function useShellTab(tabId: string): ShellTabState {
  return useShellStore((store) => store.tabs[tabId] ?? EMPTY)
}

/** The tab's state, or null when it has none (closed, or never shown). */
export function findShellTab(tabId: string): ShellTabState | null {
  return useShellStore.getState().tabs[tabId] ?? null
}

export function getShellTab(tabId: string): ShellTabState {
  return findShellTab(tabId) ?? EMPTY
}

export function updateShellTab(
  tabId: string,
  reducer: (state: ShellTabState) => ShellTabState
): void {
  useShellStore.getState().update(tabId, reducer)
}

/** The editor text and panel size as plain JSON (session restore, dragged tabs). */
export function toShellSnapshotState(tabId: string): JsonValue {
  return { ...toShellTabSnapshot(getShellTab(tabId)) }
}

/** Replaces the tab's state with a (validated) snapshot. No session is started. */
export function restoreShellSnapshot(tabId: string, state: unknown): void {
  const restored = fromShellTabSnapshot(state)
  useShellStore.setState((store) => ({ tabs: { ...store.tabs, [tabId]: restored } }))
}
