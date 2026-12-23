/**
 * Per-tab query state and its pure reducers (PROJECT.md §4, §16). The Zustand store in
 * `store.ts` keeps one `QueryTabState` per tab id; this module has no React or IPC code, so
 * it is unit-tested directly.
 *
 * Every operation (find, count, explain) carries the id chosen when it started. A response
 * whose id is not the current one belongs to a superseded call and is ignored.
 */
import type { LoadedPart } from '../results/read-page'
import { READ_PREFERENCE_MODES, type ReadPreferenceMode } from '@shared/types/connection'
import type { ExplainPlan } from '@shared/types/explain'
import type { ExplainSummary, QueryText } from '@shared/types/query'
import type { WriteErrorDetails } from '@shared/types/write-errors'
import { createChartSettings, normalizeChartSettings, type ChartSettings } from '../charts/settings'
import { indexMap, remapTree } from '../auto-refresh/keep-view'
import { parseAutoRefreshSetting, type AutoRefreshSetting } from '../auto-refresh/setting'
import { DEFAULT_EXPLAIN_DISPLAY, type ExplainDisplay } from '../explain/display'

export type ViewMode = 'tree' | 'table'
export type ResultTab = 'result' | 'chart' | 'code' | 'explain'
export type OperationKind = 'find' | 'count' | 'explain'
export type OperationStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled'

export const PAGE_SIZES = [10, 20, 50, 100, 200, 500, 1000] as const
export const DEFAULT_PAGE_SIZE = 50

/** The editable fields, as typed (skip and limit too, so partial input is kept). */
export interface QueryFields {
  filter: string
  projection: string
  sort: string
  skip: string
  limit: string
}

export const EMPTY_FIELDS: QueryFields = {
  filter: '',
  projection: '',
  sort: '',
  skip: '',
  limit: ''
}

/** Error shown to the user: an i18n code and, for server errors, the server message. */
export interface OperationError {
  code: string
  message: string
  /** A write refused by the server (`$out` / `$merge`, bulk changes): index or rules. */
  details?: WriteErrorDetails
}

export interface FindResult extends LoadedPart {
  /** Decoded documents (BSON classes preserved). */
  documents: unknown[]
  firstIndex: number
  hasMore: boolean
  durationMs: number
  query: QueryText
  page: number
  pageSize: number
  /** Read by auto-refresh: the view (tree, selection, table cells) is kept. */
  silent?: boolean
}

export interface FindRequestInfo {
  /** Goes on with the shown page ("Download more"): the loaded documents stay. */
  resume?: boolean
  query: QueryText
  page: number
  pageSize: number
  /**
   * An auto-refresh run (features/auto-refresh.md): the shown result stays on screen, not
   * faded, and an error keeps it (the error is shown by the auto-refresh status).
   */
  silent?: boolean
}

export interface OperationState {
  status: OperationStatus
  operationId: string | null
  error: OperationError | null
  /** When the running (or last) operation started (`Date.now()`), for its elapsed time. */
  startedAt?: number
}

export interface FindState extends OperationState {
  /** What the running (or last) request asked for. */
  request: FindRequestInfo | null
  /** Last successful result; kept while a new page loads or after a stop. */
  result: FindResult | null
  /** "Stop here" was chosen for the shown partial page. */
  partialDismissed?: boolean
}

export interface CountState extends OperationState {
  /** Query the count belongs to (counted or being counted). */
  query: QueryText | null
  value: number | null
  durationMs: number | null
}

export interface ExplainResult {
  summary: ExplainSummary
  /** Visual plan (features/visual-explain.md). */
  plan: ExplainPlan
  /** Decoded raw explain output. */
  raw: unknown
}

export interface ExplainState extends OperationState {
  query: QueryText | null
  result: ExplainResult | null
}

export interface TreeUiState {
  expanded: ReadonlySet<string>
  selectedId: string | null
}

export interface QueryTabState {
  fields: QueryFields
  /** null = use the connection's read preference. */
  readPreference: ReadPreferenceMode | null
  /** Timeout in ms as typed; empty = connection default. */
  timeoutMs: string
  pageSize: number
  viewMode: ViewMode
  resultTab: ResultTab
  /** Chart view settings (features/query-charts.md), kept with the tab. */
  chart: ChartSettings
  find: FindState
  count: CountState
  explain: ExplainState
  /** Plan / raw view and verbosity of the Explain view (not saved in snapshots). */
  explainDisplay: ExplainDisplay
  tree: TreeUiState
  /** Auto-refresh interval (features/auto-refresh.md); whether it runs is not kept here. */
  autoRefresh: AutoRefreshSetting | null
  /**
   * Set when the tab is opened from the tree: the tab runs its query once, as soon as it is
   * shown. Never saved in snapshots.
   */
  autoRun?: boolean
}

/** Sort of a tab opened from the tree: newest documents first (ObjectIds grow with time). */
export const OPEN_COLLECTION_SORT = '{ _id: -1 }'

const IDLE: OperationState = { status: 'idle', operationId: null, error: null }

/** Defaults of a new tab, from Settings › Queries and results. */
export interface QueryTabDefaults {
  pageSize?: number
  viewMode?: ViewMode
}

export function createQueryTabState(defaults: QueryTabDefaults = {}): QueryTabState {
  return {
    fields: EMPTY_FIELDS,
    readPreference: null,
    timeoutMs: '',
    pageSize: defaults.pageSize ?? DEFAULT_PAGE_SIZE,
    viewMode: defaults.viewMode ?? 'tree',
    resultTab: 'result',
    chart: createChartSettings(),
    find: { ...IDLE, request: null, result: null },
    count: { ...IDLE, query: null, value: null, durationMs: null },
    explain: { ...IDLE, query: null, result: null },
    explainDisplay: DEFAULT_EXPLAIN_DISPLAY,
    tree: { expanded: new Set(), selectedId: null },
    autoRefresh: null
  }
}

// ---------------------------------------------------------------------------------------------
// Field parsing

/**
 * Parses a skip/limit field: empty → 0, otherwise a non-negative safe integer. Returns null
 * when the text is not valid.
 */
export function parseCountField(text: string): number | null {
  const trimmed = text.trim()
  if (trimmed === '') return 0
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  return Number.isSafeInteger(value) ? value : null
}

/** Parses the timeout field: empty → undefined (connection default), else ms ≥ 0, or null. */
export function parseTimeoutField(text: string): number | undefined | null {
  if (text.trim() === '') return undefined
  return parseCountField(text)
}

/** The query to send, or null when skip/limit are not valid numbers. */
export function toQueryText(fields: QueryFields): QueryText | null {
  const skip = parseCountField(fields.skip)
  const limit = parseCountField(fields.limit)
  if (skip === null || limit === null) return null
  return { filter: fields.filter, projection: fields.projection, sort: fields.sort, skip, limit }
}

export function sameQuery(a: QueryText | null, b: QueryText | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.filter === b.filter &&
    a.projection === b.projection &&
    a.sort === b.sort &&
    a.skip === b.skip &&
    a.limit === b.limit
  )
}

// ---------------------------------------------------------------------------------------------
// Reducers. Each returns the same object when nothing changes (superseded responses).

export function startFind(
  state: QueryTabState,
  operationId: string,
  request: FindRequestInfo,
  startedAt = Date.now()
): QueryTabState {
  return {
    ...state,
    find: {
      ...state.find,
      status: 'running',
      operationId,
      error: null,
      request,
      startedAt,
      partialDismissed: false
    }
  }
}

export function completeFind(
  state: QueryTabState,
  operationId: string,
  result: FindResult
): QueryTabState {
  if (state.find.operationId !== operationId || state.find.status !== 'running') return state
  const previous = state.find.result
  const samePage =
    sameQuery(previous?.query ?? null, result.query) && result.page === previous?.page
  let tree = state.tree
  // A new query or page starts collapsed (a lone document is expanded); a refresh keeps
  // the expanded nodes, and an auto-refresh moves them with their documents.
  if (!samePage) {
    tree = {
      expanded: result.documents.length === 1 && !result.partial ? new Set(['0']) : new Set(),
      selectedId: null
    }
  } else if (result.silent && previous) {
    tree = remapTree(state.tree, indexMap(previous.documents, result.documents))
  }
  // The selector shows `pageSize`: after a failed or stopped change it follows the result.
  return {
    ...state,
    pageSize: result.pageSize,
    // More groups follow: the operation goes on, with the loaded documents on screen.
    find: { ...state.find, status: result.loadingBy ? 'running' : 'done', error: null, result },
    tree
  }
}

export function startCount(
  state: QueryTabState,
  operationId: string,
  query: QueryText
): QueryTabState {
  return {
    ...state,
    count: { status: 'running', operationId, error: null, query, value: null, durationMs: null }
  }
}

/** Drops the count (a total that may be stale): the counter offers Count again. */
export function forgetCount(state: QueryTabState): QueryTabState {
  return { ...state, count: { ...IDLE, query: null, value: null, durationMs: null } }
}

export function completeCount(
  state: QueryTabState,
  operationId: string,
  value: number,
  durationMs: number
): QueryTabState {
  if (state.count.operationId !== operationId || state.count.status !== 'running') return state
  return { ...state, count: { ...state.count, status: 'done', value, durationMs } }
}

export function startExplain(
  state: QueryTabState,
  operationId: string,
  query: QueryText,
  startedAt = Date.now()
): QueryTabState {
  return {
    ...state,
    explain: { status: 'running', operationId, error: null, query, result: null, startedAt }
  }
}

export function completeExplain(
  state: QueryTabState,
  operationId: string,
  result: ExplainResult
): QueryTabState {
  if (state.explain.operationId !== operationId || state.explain.status !== 'running') return state
  return { ...state, explain: { ...state.explain, status: 'done', result } }
}

export function failOperation(
  state: QueryTabState,
  kind: OperationKind,
  operationId: string,
  error: OperationError
): QueryTabState {
  const current = state[kind]
  if (current.operationId !== operationId || current.status !== 'running') return state
  // A failed auto-refresh keeps the shown result (its status shows the error).
  if (kind === 'find' && state.find.request?.silent && state.find.result) {
    return { ...state, find: { ...state.find, status: 'done', error: null } }
  }
  return { ...state, [kind]: { ...current, status: 'error', error } }
}

/** True while an auto-refresh run reads the shown page again (no running state shown). */
export function silentFindRunning(state: QueryTabState): boolean {
  return state.find.status === 'running' && state.find.request?.silent === true
}

/** True while a page on screen is still receiving documents. */
export function findLoadingMore({ find }: Pick<QueryTabState, 'find'>): boolean {
  return (
    find.status === 'running' &&
    find.result !== null &&
    (find.request?.resume === true || find.result.loadingBy === find.operationId)
  )
}

/** Marks a running operation as stopped by the user (its late response is then ignored). */
export function cancelOperation(
  state: QueryTabState,
  kind: OperationKind,
  operationId: string
): QueryTabState {
  const current = state[kind]
  if (current.operationId !== operationId || current.status !== 'running') return state
  return { ...state, [kind]: { ...current, status: 'cancelled', error: null } }
}

/** Ids of the operations currently running in the tab. */
export function runningOperations(state: QueryTabState): { kind: OperationKind; id: string }[] {
  const kinds: OperationKind[] = ['find', 'count', 'explain']
  return kinds.flatMap((kind) => {
    const op = state[kind]
    return op.status === 'running' && op.operationId ? [{ kind, id: op.operationId }] : []
  })
}

/** Total number of documents of the shown query, when a matching count is known. */
export function knownTotal(state: QueryTabState): number | null {
  const query = state.find.result?.query ?? null
  if (state.count.status !== 'done' || state.count.value === null) return null
  return sameQuery(state.count.query, query) ? state.count.value : null
}

// ---------------------------------------------------------------------------------------------
// Snapshots (session restore, tabs dragged between windows — PROJECT.md §22)

/**
 * What a tab's query state looks like on disk and between windows: only what the user typed
 * or chose. Never results, documents or anything secret.
 */
export interface QueryTabSnapshot {
  fields: QueryFields
  readPreference: ReadPreferenceMode | null
  timeoutMs: string
  pageSize: number
  viewMode: ViewMode
  resultTab: ResultTab
  chart: ChartSettings
  autoRefresh: AutoRefreshSetting | null
}

const VIEW_MODES: readonly ViewMode[] = ['tree', 'table']
const RESULT_TABS: readonly ResultTab[] = ['result', 'chart', 'code', 'explain']
/** Upper bound for a restored text field (a snapshot comes from disk or another window). */
const MAX_FIELD_LENGTH = 1_000_000

export function toQueryTabSnapshot(state: QueryTabState): QueryTabSnapshot {
  return {
    fields: { ...state.fields },
    readPreference: state.readPreference,
    timeoutMs: state.timeoutMs,
    pageSize: state.pageSize,
    viewMode: state.viewMode,
    resultTab: state.resultTab,
    chart: state.chart,
    autoRefresh: state.autoRefresh ? { ...state.autoRefresh } : null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textField(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_FIELD_LENGTH ? value : ''
}

function oneOf<T extends string>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((item) => item === value) ?? fallback
}

/**
 * A fresh tab state with the snapshot's values applied. Invalid or unknown values fall back
 * to the defaults one by one (a damaged snapshot still restores what it can).
 */
export function fromQueryTabSnapshot(value: unknown): QueryTabState {
  const base = createQueryTabState()
  if (!isRecord(value)) return base
  const fields = isRecord(value['fields']) ? value['fields'] : {}
  const pageSize = value['pageSize']
  return {
    ...base,
    fields: {
      filter: textField(fields['filter']),
      projection: textField(fields['projection']),
      sort: textField(fields['sort']),
      skip: textField(fields['skip']),
      limit: textField(fields['limit'])
    },
    readPreference: READ_PREFERENCE_MODES.find((mode) => mode === value['readPreference']) ?? null,
    timeoutMs: textField(value['timeoutMs']),
    pageSize: PAGE_SIZES.find((size) => size === pageSize) ?? DEFAULT_PAGE_SIZE,
    viewMode: oneOf(VIEW_MODES, value['viewMode'], base.viewMode),
    resultTab: oneOf(RESULT_TABS, value['resultTab'], base.resultTab),
    // Tabs saved before charts have none: the defaults.
    chart: normalizeChartSettings(value['chart']),
    // Older snapshots have none.
    autoRefresh: parseAutoRefreshSetting(value['autoRefresh'])
  }
}
