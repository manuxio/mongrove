import { useEffect, useState } from 'react'
import { useQueryStore } from '../../features/query/store'
import { useTabsStore } from '../../features/tabs/store'
import { isCollectionTab } from '../../features/tabs/types'
import type { CollectionRef } from '@shared/types/explorer'

export interface CollectionCount {
  collection: string
  /** null while loading, for views, or when the count failed. */
  count: number | null
}

/**
 * Estimated number of documents of the active tab's collection, for the status bar. Read
 * again when the active tab changes and whenever the tab shows a new result (a refresh or a
 * write re-reads the page).
 */
export function useCollectionCount(): CollectionCount | null {
  const tab = useTabsStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null)
  const result = useQueryStore((s) => (tab ? s.tabs[tab.id]?.find.result : undefined))
  const [state, setState] = useState<{ key: string; count: number | null } | null>(null)

  // SmartShell, GridFS and Users and roles tabs have no collection: no count.
  const ref: CollectionRef | null =
    tab && isCollectionTab(tab)
      ? { connectionId: tab.connectionId, database: tab.database, collection: tab.collection }
      : null
  const key = ref ? `${ref.connectionId}\u001f${ref.database}\u001f${ref.collection}` : null

  useEffect(() => {
    if (!ref || !key) return
    let cancelled = false
    window.api.explorer.estimatedCount(ref).then(
      (count) => {
        if (!cancelled) setState({ key, count })
      },
      () => {
        if (!cancelled) setState({ key, count: null })
      }
    )
    return () => {
      cancelled = true
    }
    // `ref` is rebuilt every render; `key` identifies it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, result])

  if (!ref) return null
  return { collection: ref.collection, count: state?.key === key ? state.count : null }
}
