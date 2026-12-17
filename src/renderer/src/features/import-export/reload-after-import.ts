/**
 * After an import into a collection, its open query tabs read their shown page again, as
 * after a bulk change (features/import-export.md, "Import"). Tabs with pending inline
 * changes are left alone: reloading would lose them, and a question popping up when a
 * background job ends would be out of place. No count runs (features/manual-count.md):
 * the reload forgets a known total, like Refresh.
 */
import type { JobInfo } from '@shared/types/import-export'
import { hasPendingChanges } from '../documents/store'
import { runFind } from '../query/actions'
import { getQueryTab } from '../query/store'
import { useTabsStore } from '../tabs/store'
import type { QueryTab, Tab } from '../tabs/types'

/** The query tabs showing a collection the import wrote to. */
export function importedTabs(job: JobInfo, tabs: readonly Tab[]): QueryTab[] {
  if (job.kind !== 'import') return []
  const namespaces = new Set(job.namespaces)
  return tabs.filter(
    (tab): tab is QueryTab =>
      tab.kind === 'query' &&
      tab.connectionId === job.connectionId &&
      // Database names cannot contain dots, so `database.collection` is unambiguous.
      namespaces.has(`${tab.database}.${tab.collection}`)
  )
}

/** Reloads the open query tabs of the collection an import just finished writing to. */
export function reloadAfterImport(job: JobInfo): void {
  for (const tab of importedTabs(job, useTabsStore.getState().tabs)) {
    if (hasPendingChanges(tab.id)) continue
    const find = getQueryTab(tab.id).find
    const shown = find.result
    // Nothing shown yet, or a run of the user is going on (it reads the new documents).
    if (!shown || find.status === 'running') continue
    const target = {
      connectionId: tab.connectionId,
      database: tab.database,
      collection: tab.collection
    }
    void runFind(tab.id, target, shown.query, shown.page, shown.pageSize, { forgetCount: true })
  }
}
