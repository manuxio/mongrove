/**
 * Query operations of a tab: find, background count, explain, stop. They call `window.api`
 * and record the outcome in the per-tab store. Every call gets a fresh operation id
 * (`randomId()`); responses of superseded calls are ignored by the reducers.
 */
import { fromIpc } from '@shared/bson-serialize'
import { parseShellField } from '@shared/query/parse-shell'
import type { ReadPreferenceMode } from '@shared/types/connection'
import type { CollectionRef } from '@shared/types/explorer'
import { IPC_ERROR_CODES, isIpcError } from '@shared/types/ipc'
import type { QueryText, ShellParseResult } from '@shared/types/query'
import {
  cancelOperation,
  completeCount,
  completeExplain,
  completeFind,
  failOperation,
  parseTimeoutField,
  runningOperations,
  startCount,
  startExplain,
  startFind,
  toQueryText,
  type OperationError,
  type OperationKind,
  type QueryFields,
  type QueryTabState
} from './state'
import { getQueryTab, updateQueryTab } from './store'
import { randomId } from '@renderer/lib/random-id'

export type ShellFieldName = 'filter' | 'projection' | 'sort'
export const SHELL_FIELDS: readonly ShellFieldName[] = ['filter', 'projection', 'sort']

export function toOperationError(error: unknown): OperationError {
  if (isIpcError(error)) return { code: error.code, message: error.message }
  return { code: IPC_ERROR_CODES.internal, message: '' }
}

/** Parses the three shell fields; the query to run, or null when any field is invalid. */
export function validateFields(fields: QueryFields): {
  query: QueryText | null
  results: Record<ShellFieldName, ShellParseResult>
} {
  const results = {
    filter: parseShellField(fields.filter, 'filter'),
    projection: parseShellField(fields.projection, 'projection'),
    sort: parseShellField(fields.sort, 'sort')
  }
  const valid = SHELL_FIELDS.every((name) => results[name].ok)
  return { query: valid ? toQueryText(fields) : null, results }
}

interface RequestOptions {
  readPreference?: ReadPreferenceMode
  maxTimeMS?: number
}

function requestOptions(state: QueryTabState): RequestOptions {
  const options: RequestOptions = {}
  if (state.readPreference) options.readPreference = state.readPreference
  const timeout = parseTimeoutField(state.timeoutMs)
  if (typeof timeout === 'number') options.maxTimeMS = timeout
  return options
}

function cancelRemote(operationId: string): void {
  window.api.query.cancel(operationId).catch(() => {
    // The operation may already be over; nothing to do.
  })
}

/** Cancels a running operation of one kind (no-op when idle). */
function supersede(tabId: string, kind: OperationKind): void {
  const op = getQueryTab(tabId)[kind]
  if (op.status === 'running' && op.operationId) {
    const id = op.operationId
    updateQueryTab(tabId, (state) => cancelOperation(state, kind, id))
    cancelRemote(id)
  }
}

/** Loads one page of a query. Resolves once the store is updated. */
export async function runFind(
  tabId: string,
  target: CollectionRef,
  query: QueryText,
  page: number,
  pageSize: number,
  options: { countAfter?: boolean } = {}
): Promise<void> {
  supersede(tabId, 'find')
  const operationId = randomId()
  updateQueryTab(tabId, (state) => startFind(state, operationId, { query, page, pageSize }))
  try {
    const response = await window.api.query.find({
      ...target,
      ...requestOptions(getQueryTab(tabId)),
      operationId,
      query,
      page,
      pageSize
    })
    const documents = fromIpc<unknown[]>(response.documents)
    let applied = false
    updateQueryTab(tabId, (state) => {
      const next = completeFind(state, operationId, {
        documents,
        firstIndex: response.firstIndex,
        hasMore: response.hasMore,
        durationMs: response.durationMs,
        query,
        page,
        pageSize
      })
      applied = next !== state
      return next
    })
    if (!applied || !options.countAfter) return
    if (page === 0 && !response.hasMore) {
      // The whole result fits in the first page: the count is known without asking.
      const countId = randomId()
      supersede(tabId, 'count')
      updateQueryTab(tabId, (state) =>
        completeCount(startCount(state, countId, query), countId, documents.length, 0)
      )
    } else {
      void runCount(tabId, target, query)
    }
  } catch (error) {
    updateQueryTab(tabId, (state) =>
      failOperation(state, 'find', operationId, toOperationError(error))
    )
  }
}

/** Counts the documents matching a query (background count, or "Run count"). */
export async function runCount(
  tabId: string,
  target: CollectionRef,
  query: QueryText
): Promise<void> {
  supersede(tabId, 'count')
  const operationId = randomId()
  updateQueryTab(tabId, (state) => startCount(state, operationId, query))
  try {
    const response = await window.api.query.count({
      ...target,
      ...requestOptions(getQueryTab(tabId)),
      operationId,
      query
    })
    updateQueryTab(tabId, (state) =>
      completeCount(state, operationId, response.count, response.durationMs)
    )
  } catch (error) {
    updateQueryTab(tabId, (state) =>
      failOperation(state, 'count', operationId, toOperationError(error))
    )
  }
}

export async function runExplain(
  tabId: string,
  target: CollectionRef,
  query: QueryText
): Promise<void> {
  supersede(tabId, 'explain')
  const operationId = randomId()
  updateQueryTab(tabId, (state) => startExplain(state, operationId, query))
  try {
    const response = await window.api.query.explain({
      ...target,
      ...requestOptions(getQueryTab(tabId)),
      operationId,
      query
    })
    const raw = fromIpc<unknown>(response.raw)
    updateQueryTab(tabId, (state) =>
      completeExplain(state, operationId, { summary: response.summary, raw })
    )
  } catch (error) {
    updateQueryTab(tabId, (state) =>
      failOperation(state, 'explain', operationId, toOperationError(error))
    )
  }
}

/** Stops one kind of operation, or every running operation of the tab. */
export function stopOperations(tabId: string, kind?: OperationKind): void {
  for (const op of runningOperations(getQueryTab(tabId))) {
    if (kind && op.kind !== kind) continue
    updateQueryTab(tabId, (state) => cancelOperation(state, op.kind, op.id))
    cancelRemote(op.id)
  }
}
