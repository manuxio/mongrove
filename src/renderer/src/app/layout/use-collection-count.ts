import { useCallback, useState } from 'react'
import { useTabsStore } from '../../features/tabs/store'
import { isCollectionTab } from '../../features/tabs/types'
import type { CollectionRef } from '@shared/types/explorer'

/** The count of one collection: never read on its own, only when the user asks. */
export type CollectionCountState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; count: number }
  | { status: 'error' }

export interface CollectionCount {
  collection: string
  state: CollectionCountState
  /** Counts (or counts again) the documents of the active tab's collection. */
  count: () => void
}

function keyOf(ref: CollectionRef): string {
  return `${ref.connectionId}\u001f${ref.database}\u001f${ref.collection}`
}

/**
 * Estimated number of documents of the active tab's collection, for the status bar
 * (features/manual-count.md). It is read only when the user clicks *Count documents*: never
 * on a tab change, a run or a refresh, because counting can be slow (on a view it runs the
 * whole view). The last count of each collection stays shown until the user counts again.
 */
export function useCollectionCount(): CollectionCount | null {
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null)
  const [counts, setCounts] = useState<ReadonlyMap<string, CollectionCountState>>(new Map())

  // SmartShell, GridFS and Users and roles tabs have no collection: no count.
  const ref: CollectionRef | null =
    tab && isCollectionTab(tab)
      ? { connectionId: tab.connectionId, database: tab.database, collection: tab.collection }
      : null
  const key = ref ? keyOf(ref) : null

  const count = useCallback(() => {
    if (!ref || !key) return
    const put = (state: CollectionCountState): void =>
      setCounts((current) => new Map(current).set(key, state))
    put({ status: 'running' })
    window.api.explorer.estimatedCount(ref).then(
      // null: no estimate (e.g. the server refused it).
      (value) => put(value === null ? { status: 'error' } : { status: 'done', count: value }),
      () => put({ status: 'error' })
    )
    // `ref` is rebuilt every render; `key` identifies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  if (!ref || !key) return null
  return { collection: ref.collection, state: counts.get(key) ?? { status: 'idle' }, count }
}
