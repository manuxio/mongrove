/**
 * Requests to open the bulk change editor (features/bulk-changes.md, "Where it opens"). The
 * result toolbar, the results' context menu, the side tree and the command palette all put
 * a request here; the query tab it names (`useBulkChanges`) takes it and opens the editor,
 * so the editor always belongs to a tab: its query, selection, lock and reload.
 */
import { create } from 'zustand'
import type { BulkKind } from '@shared/types/bulk'
import type { CollectionRef } from '@shared/types/explorer'
import { useTabsStore } from '../tabs/store'

export type BulkScope = 'filter' | 'selection'

export interface BulkOpenRequest {
  tabId: string
  kind: BulkKind
  /** `_id`s of the documents selected in the tab (decoded BSON values); may be empty. */
  selection: readonly unknown[]
  /** Which documents the editor starts on. `selection` needs a non-empty selection. */
  scope: BulkScope
}

interface BulkRequestState {
  request: BulkOpenRequest | null
}

export const useBulkRequests = create<BulkRequestState>()(() => ({ request: null }))

/** Asks the tab `request.tabId` to open the editor. */
export function requestBulk(request: BulkOpenRequest): void {
  const scope =
    request.scope === 'selection' && request.selection.length === 0 ? 'filter' : request.scope
  useBulkRequests.setState({ request: { ...request, scope } })
}

/** Takes the pending request of a tab (null when there is none). */
export function takeBulkRequest(tabId: string): BulkOpenRequest | null {
  const { request } = useBulkRequests.getState()
  if (!request || request.tabId !== tabId) return null
  useBulkRequests.setState({ request: null })
  return request
}

const sameCollection = (a: CollectionRef, b: CollectionRef): boolean =>
  a.connectionId === b.connectionId && a.database === b.database && a.collection === b.collection

/**
 * Tree and palette: opens the editor over a query tab of the collection: the active tab when
 * it shows it, else another open tab of it, else a new tab. Returns the tab id.
 */
export function openBulkForCollection(ref: CollectionRef, kind: BulkKind): string {
  const tabs = useTabsStore.getState()
  const queryTabs = tabs.tabs.filter(
    (tab): tab is Extract<typeof tab, { kind: 'query' }> => tab.kind === 'query'
  )
  const active = queryTabs.find((tab) => tab.id === tabs.activeTabId && sameCollection(tab, ref))
  const existing = active ?? queryTabs.find((tab) => sameCollection(tab, ref))
  const tabId = existing ? existing.id : tabs.openQueryTab(ref)
  if (existing) tabs.activateTab(existing.id)
  requestBulk({ tabId, kind, selection: [], scope: 'filter' })
  return tabId
}
