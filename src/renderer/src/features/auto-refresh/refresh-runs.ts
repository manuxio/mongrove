/**
 * The silent runs of auto-refresh (features/auto-refresh.md): the shown page of the
 * last-run query or pipeline read again. No history entry, no count, the view is kept
 * (page, page size, view mode, tree nodes and the selection of documents still there).
 */
import type { CollectionRef } from '@shared/types/explorer'
import { runPipeline } from '../aggregation/actions'
import { getAggregationTab } from '../aggregation/store'
import { carrySelection } from '../documents/store'
import { runFind } from '../query/actions'
import { getQueryTab } from '../query/store'
import { indexMap, remapSelection } from './keep-view'
import type { AutoRefreshOutcome } from './store'

/** Reads the shown page of a query tab again. */
export async function refreshQueryTab(
  tabId: string,
  target: CollectionRef
): Promise<AutoRefreshOutcome> {
  const find = getQueryTab(tabId).find
  const previous = find.result
  // Nothing shown, or a run of the user is going on (never two runs at once).
  if (!previous || find.status === 'running' || find.status === 'error') {
    return { status: 'skipped' }
  }
  const { query, page, pageSize } = previous
  const outcome = await runFind(tabId, target, query, page, pageSize, { silent: true })
  const next = getQueryTab(tabId).find.result
  if (outcome.status === 'done' && next && next !== previous) {
    const map = indexMap(previous.documents, next.documents)
    carrySelection(tabId, previous, next, (selection) => remapSelection(selection, map))
  }
  return outcome
}

/** Reads the shown page of an aggregation tab again. */
export async function refreshAggregationTab(
  tabId: string,
  target: CollectionRef
): Promise<AutoRefreshOutcome> {
  const run = getAggregationTab(tabId).run
  const last = run.result
  if (!last || run.status === 'running' || run.status === 'error') return { status: 'skipped' }
  return runPipeline(tabId, target, last.stages, last.page, last.pageSize, { silent: true })
}
