/**
 * Per-tab state of the statistics and schema tabs, seen from the tabs store: clean-up when a
 * tab closes and the filter handed over by a query tab.
 */
import { disposeSchemaTab, updateSchemaTab } from './schema/schema-store'
import { useStatsStore } from './stats/stats-store'

/** Forgets a tab's cached statistics and stops its running schema analysis. */
export function disposeInsightsTab(tabId: string): void {
  useStatsStore.getState().remove(tabId)
  disposeSchemaTab(tabId)
}

/** Puts a query tab's filter in a schema tab's Filter field (nothing runs). */
export function setSchemaFilter(tabId: string, filter: string): void {
  updateSchemaTab(tabId, (state) => ({ ...state, filter }))
}
