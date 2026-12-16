import { create } from 'zustand'
import type { DefaultQuery, Library, SavedQuery } from '@shared/types/library'

export interface LibraryState extends Library {
  loaded: boolean
  /** Idempotent: loads the saved and default queries and follows main's changes. */
  init: () => Promise<void>
}

let initPromise: Promise<void> | null = null

export const useLibraryStore = create<LibraryState>()((set) => ({
  queries: [],
  defaults: [],
  pipelines: [],
  scripts: [],
  loaded: false,
  init() {
    if (!initPromise) {
      window.api.library.onChanged((library) => set({ ...library, loaded: true }))
      initPromise = window.api.library
        .get()
        .then((library) => set({ ...library, loaded: true }))
        .catch(() => {
          initPromise = null
        })
    }
    return initPromise ?? Promise.resolve()
  }
}))

interface CollectionNames {
  database: string
  collection: string
}

/** The default query of a collection (any connection), if set. */
export function defaultQueryFor(ref: CollectionNames): DefaultQuery | null {
  return (
    useLibraryStore
      .getState()
      .defaults.find((d) => d.database === ref.database && d.collection === ref.collection) ?? null
  )
}

/** Saved queries usable on a collection: its own first, then the global ones, by name. */
export function savedQueriesFor(
  queries: readonly SavedQuery[],
  ref: CollectionNames
): SavedQuery[] {
  const own = queries.filter(
    (q) =>
      q.scope === 'collection' && q.database === ref.database && q.collection === ref.collection
  )
  const global = queries.filter((q) => q.scope === 'global')
  const byName = (a: SavedQuery, b: SavedQuery): number => a.name.localeCompare(b.name)
  return [...own.sort(byName), ...global.sort(byName)]
}
