import { create } from 'zustand'
import type { CollectionRef } from '@shared/types/explorer'
import {
  EMPTY_PENDING,
  pendingCount,
  type CommitSummary,
  type PendingState
} from './pending-changes'
import { EMPTY_SELECTION, type DocumentSelection } from './selection'

/**
 * Per-tab document editing state, keyed by tab id: the selection (valid only for the page
 * it was made on) and the pending inline changes. Memory only: never in the session file.
 */
export interface DocumentsTabState {
  selection: DocumentSelection
  /** The result object (page) the selection belongs to; another page means no selection. */
  selectionOf: unknown
  pending: PendingState
  /** Collection the pending changes are written to. */
  target: CollectionRef | null
  /** Outcome of the last commit, shown until the next change. */
  lastCommit: CommitSummary | null
}

export const EMPTY_TAB_STATE: DocumentsTabState = {
  selection: EMPTY_SELECTION,
  selectionOf: null,
  pending: EMPTY_PENDING,
  target: null,
  lastCommit: null
}

interface DocumentsStore {
  tabs: Record<string, DocumentsTabState>
  update: (tabId: string, reducer: (state: DocumentsTabState) => DocumentsTabState) => void
  removeTab: (tabId: string) => void
}

export const useDocumentsStore = create<DocumentsStore>()((set) => ({
  tabs: {},
  update: (tabId, reducer) =>
    set((store) => {
      const current = store.tabs[tabId] ?? EMPTY_TAB_STATE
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

export function getDocumentsTab(tabId: string): DocumentsTabState {
  return useDocumentsStore.getState().tabs[tabId] ?? EMPTY_TAB_STATE
}

export function updateDocumentsTab(
  tabId: string,
  reducer: (state: DocumentsTabState) => DocumentsTabState
): void {
  useDocumentsStore.getState().update(tabId, reducer)
}

export function useDocumentsTab(tabId: string): DocumentsTabState {
  return useDocumentsStore((store) => store.tabs[tabId] ?? EMPTY_TAB_STATE)
}

/** The selection of the shown page (empty when it was made on another page or query). */
export function selectionFor(state: DocumentsTabState, result: unknown): DocumentSelection {
  return result !== null && state.selectionOf === result ? state.selection : EMPTY_SELECTION
}

export function setSelection(tabId: string, result: unknown, selection: DocumentSelection): void {
  updateDocumentsTab(tabId, (s) => ({ ...s, selection, selectionOf: result }))
}

/** True when the tab has pending inline changes. */
export function hasPendingChanges(tabId: string): boolean {
  return pendingCount(getDocumentsTab(tabId).pending) > 0
}

/**
 * Moves the selection made on page `from` to page `to` (the same page read again by
 * auto-refresh), with `remap` giving the selection on the new page.
 */
export function carrySelection(
  tabId: string,
  from: unknown,
  to: unknown,
  remap: (selection: DocumentSelection) => DocumentSelection
): void {
  updateDocumentsTab(tabId, (s) =>
    from !== null && s.selectionOf === from
      ? { ...s, selection: remap(s.selection), selectionOf: to }
      : s
  )
}
