/**
 * Reading a chart's documents through `window.api.charts` (features/query-charts.md). The
 * first read of a source also discovers its fields (every field of up to 1,000 documents);
 * later reads project only the fields used. Every read has a fresh operation id; a response
 * of a superseded or stopped read is ignored.
 */
import { fromIpc } from '@shared/bson-serialize'
import type { ChartSort, ChartSource } from '@shared/types/charts'
import type { ReadPreferenceMode } from '@shared/types/connection'
import type { CollectionRef } from '@shared/types/explorer'
import { randomId } from '@renderer/lib/random-id'
import { toOperationError } from '../query/actions'
import { discoverFields, type FieldInfo } from './field-discovery'
import { getChartRuntime, useChartStore } from './store'

/** Documents read (every field) to discover the fields of a new source. */
export const DISCOVERY_LIMIT = 1_000

/** What to read once the fields are known. */
export interface ChartReadPlan {
  dataKey: string
  sort: ChartSort | null
  /** Fields used (empty: only `_id`). */
  fields: string[]
  /** Every field the chart needs is chosen (else the discovery read is all there is). */
  ready: boolean
}

export interface ChartReadParams {
  target: CollectionRef
  source: ChartSource
  sourceKey: string
  maxDocuments: number
  readPreference?: ReadPreferenceMode
  maxTimeMS?: number
  /** The plan for the fields known (after discovery, with the defaults filled). */
  plan: (fields: readonly FieldInfo[]) => ChartReadPlan
  /** Keeps the chart on screen while reading (refresh). */
  silent?: boolean
}

function sameSort(a: ChartSort | null, b: ChartSort | null): boolean {
  return a?.field === b?.field && a?.direction === b?.direction
}

async function readDocuments(
  params: ChartReadParams,
  operationId: string,
  limit: number,
  sort: ChartSort | null,
  fields: string[] | undefined
): Promise<{ documents: unknown[]; durationMs: number }> {
  const response = await window.api.charts.read({
    ...params.target,
    operationId,
    source: params.source,
    limit,
    ...(fields ? { fields } : {}),
    ...(sort ? { sort } : {}),
    ...(params.readPreference ? { readPreference: params.readPreference } : {}),
    ...(params.maxTimeMS !== undefined ? { maxTimeMS: params.maxTimeMS } : {})
  })
  const documents = fromIpc(response.documents)
  return {
    documents: Array.isArray(documents) ? (documents as unknown[]) : [],
    durationMs: response.durationMs
  }
}

/** Stops the tab's running read (no-op when idle). */
export function stopChartRead(tabId: string): void {
  const runtime = getChartRuntime(tabId)
  if (runtime.status !== 'running' || !runtime.operationId) return
  const id = runtime.operationId
  useChartStore
    .getState()
    .update(tabId, (state) =>
      state.operationId === id && state.status === 'running'
        ? { ...state, status: 'cancelled', error: null }
        : state
    )
  window.api.charts.cancel(id).catch(() => {
    // Already over.
  })
}

export async function loadChartData(tabId: string, params: ChartReadParams): Promise<void> {
  stopChartRead(tabId)
  const store = useChartStore.getState()
  const operationId = randomId()
  const startedAt = Date.now()
  const previous = getChartRuntime(tabId)
  store.update(tabId, (state) => ({
    ...state,
    status: 'running',
    operationId,
    error: null,
    startedAt,
    silent: params.silent === true && state.data !== null
  }))
  const current = (id: string): boolean => {
    const runtime = getChartRuntime(tabId)
    return runtime.operationId === id && runtime.status === 'running'
  }
  // One read id per call: a second read in the same call gets a derived id.
  let reads = 0
  let activeId = operationId
  const nextId = (): string => (reads++ === 0 ? operationId : `${operationId}-${reads}`)
  try {
    let discovered = previous.sourceKey === params.sourceKey ? previous.discovered : null
    // Nothing chosen to plot yet: read every field again (fields may have appeared).
    if (discovered && !params.plan(discovered).ready) discovered = null
    let result: { documents: unknown[]; durationMs: number; fields: string[] | null } | null = null
    let partial = false
    if (!discovered) {
      const initialSort = params.plan([]).sort
      const full = await readDocuments(
        params,
        nextId(),
        Math.min(params.maxDocuments, DISCOVERY_LIMIT),
        initialSort,
        undefined
      )
      if (!current(operationId)) return
      discovered = discoverFields(full.documents)
      const next = params.plan(discovered)
      if (
        !next.ready ||
        (params.maxDocuments <= DISCOVERY_LIMIT && sameSort(initialSort, next.sort))
      ) {
        result = { ...full, fields: null }
        // Fewer documents than asked for: read again once the chart's fields are chosen.
        partial = params.maxDocuments > DISCOVERY_LIMIT
      }
    }
    const plan = params.plan(discovered)
    if (!result) {
      const fields = plan.fields.length > 0 ? plan.fields : ['_id']
      // Running ids are tracked by the store: show the second read's id so Stop reaches it.
      const id = nextId()
      useChartStore
        .getState()
        .update(tabId, (state) =>
          state.operationId === activeId ? { ...state, operationId: id } : state
        )
      activeId = id
      const data = await readDocuments(params, id, params.maxDocuments, plan.sort, fields)
      if (!current(id)) return
      result = { ...data, fields }
    }
    const finalId = activeId
    const found = discovered
    const read = result
    useChartStore.getState().update(tabId, (state) =>
      state.operationId !== finalId || state.status !== 'running'
        ? state
        : {
            ...state,
            status: 'done',
            silent: false,
            error: null,
            dataKey: partial ? `${plan.dataKey}#discovery` : plan.dataKey,
            sourceKey: params.sourceKey,
            discovered: found,
            data: { documents: read.documents, fields: read.fields, durationMs: read.durationMs }
          }
    )
  } catch (error) {
    const id = activeId
    useChartStore
      .getState()
      .update(tabId, (state) =>
        state.operationId !== id || state.status !== 'running'
          ? state
          : { ...state, status: 'error', silent: false, error: toOperationError(error) }
      )
  }
}
