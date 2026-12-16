import { create } from 'zustand'
import type { HistoryChange, HistoryEntry } from '@shared/types/history'
import { DEFAULT_HISTORY_LIMIT } from '@shared/types/history'
import { useSettingsStore } from '../settings/settings-store'
import {
  DEFAULT_FILTERS,
  type HistoryContext,
  type HistoryFilters,
  type HistoryScope
} from './history-model'

export interface OpenPanelOptions {
  /** Context of a tree node; without it the panel follows the active tab. */
  context?: HistoryContext
  scope?: HistoryScope
}

export interface HistoryState {
  /** Newest first, as main keeps them. */
  entries: HistoryEntry[]
  loaded: boolean
  /** Idempotent: loads the history and follows main's changes. */
  init: () => Promise<void>
  reload: () => Promise<void>
  /** Applies a `history:changed` event. */
  apply: (change: HistoryChange) => void

  /** The docked side panel (Ctrl+H). */
  panelOpen: boolean
  /** Context chosen in the tree; null = follow the active tab. */
  pinned: HistoryContext | null
  /** null = the narrowest scope of the context. */
  scope: HistoryScope | null
  filters: HistoryFilters
  openPanel: (options?: OpenPanelOptions) => void
  closePanel: () => void
  togglePanel: () => void
  setScope: (scope: HistoryScope) => void
  setFilters: (patch: Partial<HistoryFilters>) => void
}

let initPromise: Promise<void> | null = null

function limit(): number {
  return useSettingsStore.getState().settings?.query.historyLimit ?? DEFAULT_HISTORY_LIMIT
}

export const useHistoryStore = create<HistoryState>()((set, get) => ({
  entries: [],
  loaded: false,

  init() {
    if (!initPromise) {
      window.api.history.onChanged((change) => get().apply(change))
      initPromise = get()
        .reload()
        .catch(() => {
          // Kept empty; the next change event reloads.
          initPromise = null
        })
    }
    return initPromise ?? Promise.resolve()
  },

  async reload() {
    const entries = await window.api.history.list()
    set({ entries, loaded: true })
  },

  apply(change) {
    switch (change.kind) {
      case 'added':
        set((state) => ({
          entries: [change.entry, ...state.entries.filter((e) => e.id !== change.entry.id)].slice(
            0,
            limit()
          )
        }))
        break
      case 'updated':
        set((state) => ({
          entries: state.entries.map((e) => (e.id === change.entry.id ? change.entry : e))
        }))
        break
      case 'removed': {
        const ids = new Set(change.ids)
        set((state) => ({ entries: state.entries.filter((e) => !ids.has(e.id)) }))
        break
      }
      case 'reset':
        void get()
          .reload()
          .catch(() => undefined)
        break
    }
  },

  panelOpen: false,
  pinned: null,
  scope: null,
  filters: DEFAULT_FILTERS,

  openPanel(options = {}) {
    set({
      panelOpen: true,
      pinned: options.context ?? null,
      scope: options.scope ?? null
    })
  },
  closePanel() {
    set({ panelOpen: false })
  },
  togglePanel() {
    if (get().panelOpen) set({ panelOpen: false })
    else get().openPanel()
  },
  setScope(scope) {
    set({ scope })
  },
  setFilters(patch) {
    set((state) => ({ filters: { ...state.filters, ...patch } }))
  }
}))
