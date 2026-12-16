/**
 * Reopening a recorded or saved query in a query tab (features/query-history.md, "Reopen").
 * The fields are filled in and the query runs once the tab is shown (`autoRun`); that run is
 * recorded in the history like any other.
 */
import type { CollectionRef } from '@shared/types/explorer'
import type { QueryText } from '@shared/types/query'
import { useConnectionsStore } from '../connections/store'
import { updateQueryTab } from '../query/store'
import { useTabsStore } from '../tabs/store'
import { queryToFields } from './history-model'
import { consumeSkipRecord } from './record'

/** Fills a query tab with the query and runs it (when it is shown). */
export function loadIntoTab(tabId: string, query: QueryText, run = true): void {
  updateQueryTab(tabId, (state) => ({ ...state, fields: queryToFields(query), autoRun: run }))
  useTabsStore.getState().activateTab(tabId)
}

/** Opens a new query tab on `ref` (connecting first when needed) and runs the query. */
export async function openInNewTab(ref: CollectionRef, query: QueryText): Promise<boolean> {
  const connections = useConnectionsStore.getState()
  if (connections.statuses[ref.connectionId]?.state !== 'connected') {
    // Silent: no "restore the previous tabs?" offer for a connection opened from the history.
    await connections.connect(ref.connectionId, { silent: true })
    if (useConnectionsStore.getState().statuses[ref.connectionId]?.state !== 'connected') {
      return false
    }
  }
  const tabId = useTabsStore.getState().openQueryTab(ref)
  // This run is the user's choice: record it (unlike opening a collection from the tree).
  consumeSkipRecord(tabId)
  loadIntoTab(tabId, query)
  return true
}

/** The active tab when it is a query tab. */
export function activeQueryTab(): (CollectionRef & { id: string }) | null {
  const { tabs, activeTabId } = useTabsStore.getState()
  const tab = tabs.find((t) => t.id === activeTabId)
  return tab?.kind === 'query' ? tab : null
}

/** "Open": in the active tab when it is on the same collection, otherwise in a new tab. */
export function openQuery(ref: CollectionRef, query: QueryText): void {
  const active = activeQueryTab()
  if (
    active &&
    active.connectionId === ref.connectionId &&
    active.database === ref.database &&
    active.collection === ref.collection
  ) {
    loadIntoTab(active.id, query)
    return
  }
  void openInNewTab(ref, query)
}
