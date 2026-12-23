/**
 * Per-tab state of the SmartShell (features/smartshell.md) and its pure reducers. The
 * Zustand store in `store.ts` keeps one `ShellTabState` per tab id; this module has no React
 * or IPC code, so it is unit-tested directly.
 *
 * Every run carries the id chosen when it started: output events and responses of another
 * run are ignored.
 */
import { tokenizer, tokTypes as tt, type Token } from 'acorn'
import { EJSON } from 'bson'
import { fromIpc, type EjsonPayload } from '@shared/bson-serialize'
import { findDestructiveCalls, type DestructiveCall } from '@shared/shell/destructive-scan'
import {
  SHELL_ERROR_CODES,
  SHELL_START_ERROR_CODES,
  SHELL_NOTICES,
  type ShellError,
  type ShellEvaluateResponse,
  type ShellStartResponse,
  type ShellValue
} from '@shared/types/shell'
import type { OperationError } from '../query/state'

/** The console keeps this many lines; older ones are dropped with a notice. */
export const MAX_CONSOLE_LINES = 5000
/** Lines of the run code echoed in the console (the rest is shown as "…"). */
export const MAX_ECHO_LINES = 10
/** Smallest output panel height, in px. */
export const MIN_OUTPUT_SIZE = 120

export type ShellStatus =
  /** Not started yet (the tab was never shown). */
  | 'idle'
  | 'starting'
  | 'ready'
  | 'running'
  /** The last run was stopped by the user; the shell is usable. */
  | 'stopped'
  /** The shell process is not running (it died and could not start again). */
  | 'crashed'
  /** The shell could not be started (see `startError`). */
  | 'error'

export interface ShellSessionInfo {
  id: string
  runtimeVersion: string
  /** Writes are refused (locked tab or read-only access). */
  readOnly: boolean
  /** Time limit applied while read-only, in ms; 0 = none. */
  timeLimitMs: number
  /** The lock state last sent to the session. */
  locked: boolean
}

/** A notice in the `shell` namespace, with its ICU values. */
export interface ShellNotice {
  key: string
  values?: Record<string, string | number>
}

/** An error shown in the console: Mongrove's own (i18n key) or the runtime's (untranslated). */
export interface ConsoleError {
  /** The error name (`MongoServerError`…), untranslated; empty for Mongrove's own errors. */
  name: string
  message: string
  /** i18n key (with namespace) of Mongrove's own errors. */
  key?: string
}

export type ConsoleEntry =
  | { id: number; kind: 'input'; text: string }
  | { id: number; kind: 'print'; text: string }
  | { id: number; kind: 'result'; text: string }
  | { id: number; kind: 'error'; error: ConsoleError }
  | { id: number; kind: 'notice'; notice: ShellNotice }

export type ShellViewMode = 'tree' | 'table' | 'json'

/** A document or cursor result of a run, shown in its own output tab. */
export interface ShellResult {
  /** Unique in the tab (the output tab value). */
  id: string
  /** "Result N". */
  number: number
  /** Method name (`find`, `aggregate`…), untranslated; null when unknown. */
  operation: string | null
  /** mongosh's result type. */
  type: string | null
  /** The decoded documents of the current batch. */
  documents: unknown[]
  /** The batch as canonical EJSON (JSON view). */
  ejson: EjsonPayload
  /** 0-based index of the first document of the batch. */
  firstIndex: number
  durationMs: number
  /** A cursor with more documents (`it`). */
  hasMore: boolean
  /** The cursor is still the session's last one, so `it` continues it. */
  canFetchMore: boolean
  loadingMore: boolean
  viewMode: ShellViewMode
}

/** The run in progress. */
export interface ShellRun {
  id: string
  /** `more`: fetching the next batch of `resultId` (`it`). */
  kind: 'code' | 'more'
  resultId: string | null
}

export interface ShellTabState {
  text: string
  status: ShellStatus
  session: ShellSessionInfo | null
  startError: OperationError | null
  run: ShellRun | null
  console: ConsoleEntry[]
  /** Lines in `console`. */
  consoleLines: number
  /** Lines dropped from the start of the console. */
  droppedLines: number
  nextEntryId: number
  results: ShellResult[]
  /** Runs that produced results (numbers result ids). */
  runCount: number
  /** 'console' or a result id. */
  activeOutput: string
  /** Output panel height in px; null = the layout default. */
  outputSize: number | null
  /** Restored from a snapshot: the session variables are gone (said on the first run). */
  restored: boolean
  /** The view of new results (the last one chosen). */
  viewMode: ShellViewMode
  /**
   * The last finished run and the id of its first closing entry (value or error): prints of
   * that run that arrive after its response go before that entry.
   */
  lastRun: { id: string; tailEntryId: number } | null
  /** The saved script the editor text was loaded from or saved as (Save updates it). */
  scriptId: string | null
}

export const CONSOLE_OUTPUT = 'console'

export function createShellTabState(text = ''): ShellTabState {
  return {
    text,
    status: 'idle',
    session: null,
    startError: null,
    run: null,
    console: [],
    consoleLines: 0,
    droppedLines: 0,
    nextEntryId: 1,
    results: [],
    runCount: 0,
    activeOutput: CONSOLE_OUTPUT,
    outputSize: null,
    restored: false,
    viewMode: 'tree',
    lastRun: null,
    scriptId: null
  }
}

// ---------------------------------------------------------------------------------------
// Console

function entryLines(entry: ConsoleEntry): number {
  switch (entry.kind) {
    case 'notice':
      return 1
    case 'error':
      return entry.error.message.split('\n').length
    default:
      return entry.text.split('\n').length
  }
}

/** Keeps the last `maxLines` lines of a text entry that alone is too long. */
function cutEntry(entry: ConsoleEntry, maxLines: number): ConsoleEntry {
  if (entry.kind === 'notice' || entry.kind === 'error') return entry
  const lines = entry.text.split('\n')
  return { ...entry, text: lines.slice(lines.length - maxLines).join('\n') }
}

export type NewConsoleEntry =
  | { kind: 'input' | 'print' | 'result'; text: string }
  | { kind: 'error'; error: ConsoleError }
  | { kind: 'notice'; notice: ShellNotice }

/**
 * Appends entries to the console (or inserts them before the entry `beforeId`, when it is
 * still there), keeping at most `maxLines` lines: the oldest entries are dropped (and counted
 * in `droppedLines`); a single entry longer than the limit keeps its last lines.
 */
export function appendConsole(
  state: ShellTabState,
  added: readonly NewConsoleEntry[],
  maxLines = MAX_CONSOLE_LINES,
  beforeId?: number
): ShellTabState {
  if (added.length === 0) return state
  let nextId = state.nextEntryId
  let entries = [...state.console]
  let lines = state.consoleLines
  let dropped = state.droppedLines
  const created: ConsoleEntry[] = []
  for (const item of added) {
    let entry: ConsoleEntry = { ...item, id: nextId++ }
    let count = entryLines(entry)
    if (count > maxLines) {
      dropped += count - maxLines
      entry = cutEntry(entry, maxLines)
      count = maxLines
    }
    created.push(entry)
    lines += count
  }
  const at = beforeId === undefined ? -1 : entries.findIndex((e) => e.id === beforeId)
  if (at === -1) entries.push(...created)
  else entries.splice(at, 0, ...created)
  let start = 0
  while (lines > maxLines && start < entries.length - 1) {
    const first = entries[start]
    if (!first) break
    const count = entryLines(first)
    lines -= count
    dropped += count
    start += 1
  }
  if (start > 0) entries = entries.slice(start)
  return {
    ...state,
    console: entries,
    consoleLines: lines,
    droppedLines: dropped,
    nextEntryId: nextId
  }
}

export function clearConsole(state: ShellTabState): ShellTabState {
  return { ...state, console: [], consoleLines: 0, droppedLines: 0 }
}

/** The code as echoed in the console: at most `MAX_ECHO_LINES` lines. */
export function echoText(code: string): string {
  const lines = code.replace(/\s+$/, '').split('\n')
  if (lines.length <= MAX_ECHO_LINES) return lines.join('\n')
  return [...lines.slice(0, MAX_ECHO_LINES), '…'].join('\n')
}

// ---------------------------------------------------------------------------------------
// Values and operation names

/** Result types of mongosh and the method that usually produces them. */
const TYPE_OPERATIONS: Readonly<Record<string, string>> = {
  Cursor: 'find',
  AggregationCursor: 'aggregate',
  RunCommandCursor: 'runCommand',
  ChangeStreamCursor: 'watch',
  InsertOneResult: 'insertOne',
  InsertManyResult: 'insertMany',
  UpdateResult: 'update',
  DeleteResult: 'delete',
  BulkWriteResult: 'bulkWrite',
  ExplainOutput: 'explain',
  CommandResult: 'runCommand'
}

/** Method names that name a result tab (the last one called wins). */
const OPERATIONS = new Set([
  'find',
  'findOne',
  'aggregate',
  'countDocuments',
  'estimatedDocumentCount',
  'count',
  'distinct',
  'insertOne',
  'insertMany',
  'updateOne',
  'updateMany',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndUpdate',
  'findOneAndReplace',
  'findOneAndDelete',
  'bulkWrite',
  'explain',
  'getIndexes',
  'createIndex',
  'createIndexes',
  'stats',
  'runCommand',
  'adminCommand',
  'getCollectionInfos',
  'currentOp',
  'serverStatus',
  'status',
  'hello',
  'isMaster',
  'listCollections',
  'getUsers',
  'getRoles',
  'watch'
])

function readTokens(code: string): Token[] {
  const tokens: Token[] = []
  try {
    for (const token of tokenizer(code, { ecmaVersion: 'latest', allowHashBang: true })) {
      tokens.push(token)
    }
  } catch {
    // Incomplete code: use the tokens read so far.
  }
  return tokens
}

/** Names of the methods called in `code` (`a.b(…)`, `a?.b(…)`), in order; strings ignored. */
export function calledMethods(code: string): string[] {
  const tokens = readTokens(code)
  const names: string[] = []
  for (let i = 1; i < tokens.length - 1; i++) {
    const token = tokens[i]
    const before = tokens[i - 1]
    const after = tokens[i + 1]
    if (!token || !before || !after || token.type !== tt.name) continue
    const member = before.type === tt.dot || before.type === tt.questionDot
    // `value` is set at run time but missing from acorn's type declarations.
    const name = (token as Token & { value?: unknown }).value
    if (member && after.type === tt.parenL && typeof name === 'string') names.push(name)
  }
  return names
}

/**
 * The operation of a result tab ("Result 1 · aggregate"): the last known operation called
 * in the code, else the one that produces the result type, else null.
 */
export function operationName(code: string, type: string | null): string | null {
  const called = calledMethods(code).filter((name) => OPERATIONS.has(name))
  const last = called[called.length - 1]
  if (last) return last
  return type ? (TYPE_OPERATIONS[type] ?? null) : null
}

function isDocument(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  if ('_bsontype' in value) return false
  if (value instanceof Date) return false
  return true
}

/**
 * The documents a value shows in the Tree / Table views: a document, or an array (cursor
 * batch) of documents. Null for scalars, arrays of scalars and values without EJSON.
 */
export function resultDocuments(value: ShellValue): unknown[] | null {
  if (value.ejson === null) return null
  let decoded: unknown
  try {
    decoded = fromIpc(value.ejson)
  } catch {
    return null
  }
  if (Array.isArray(decoded)) {
    const isCursor = value.hasMore !== undefined
    if (decoded.length === 0) return isCursor ? [] : null
    return decoded.every(isDocument) ? decoded : null
  }
  return isDocument(decoded) ? [decoded] : null
}

/** A result's batch for the JSON view: relaxed Extended JSON, indented. */
export function resultJson(ejson: EjsonPayload): string {
  try {
    return EJSON.stringify(fromIpc(ejson), undefined, 2, { relaxed: true })
  } catch {
    return JSON.stringify(ejson, null, 2)
  }
}

// ---------------------------------------------------------------------------------------
// Session

export function startingSession(state: ShellTabState): ShellTabState {
  return { ...state, status: 'starting', startError: null }
}

export function sessionStarted(
  state: ShellTabState,
  response: ShellStartResponse,
  locked: boolean
): ShellTabState {
  return {
    ...state,
    status: 'ready',
    startError: null,
    session: {
      id: response.sessionId,
      runtimeVersion: response.runtimeVersion,
      readOnly: response.readOnly,
      timeLimitMs: response.timeLimitMs,
      locked
    }
  }
}

export function sessionFailed(state: ShellTabState, error: OperationError): ShellTabState {
  return { ...state, status: 'error', session: null, startError: error, run: null }
}

export function lockChanged(
  state: ShellTabState,
  sessionId: string,
  locked: boolean,
  readOnly: boolean,
  timeLimitMs: number
): ShellTabState {
  if (state.session?.id !== sessionId) return state
  return { ...state, session: { ...state.session, locked, readOnly, timeLimitMs } }
}

/** Restart shell: a new process; results and variables are gone. */
export function sessionRestarted(state: ShellTabState): ShellTabState {
  const next: ShellTabState = {
    ...state,
    status: 'ready',
    run: null,
    results: [],
    activeOutput: CONSOLE_OUTPUT
  }
  return appendConsole(next, [{ kind: 'notice', notice: { key: 'notice.restartedByUser' } }])
}

// ---------------------------------------------------------------------------------------
// Runs

/** Starts a run of `code`: echoes it, clears the previous results, shows the console. */
export function startRun(state: ShellTabState, runId: string, code: string): ShellTabState {
  let next: ShellTabState = {
    ...state,
    status: 'running',
    run: { id: runId, kind: 'code', resultId: null },
    results: [],
    activeOutput: CONSOLE_OUTPUT
  }
  if (state.restored) {
    next = appendConsole({ ...next, restored: false }, [
      { kind: 'notice', notice: { key: 'notice.restoredSession' } }
    ])
  }
  return appendConsole(next, [{ kind: 'input', text: echoText(code) }])
}

/** Starts fetching the next batch of a cursor result (`it`). */
export function startMore(state: ShellTabState, runId: string, resultId: string): ShellTabState {
  const result = state.results.find((r) => r.id === resultId)
  if (!result?.canFetchMore || !result.hasMore || state.run) return state
  return {
    ...state,
    status: 'running',
    run: { id: runId, kind: 'more', resultId },
    results: state.results.map((r) => (r.id === resultId ? { ...r, loadingMore: true } : r))
  }
}

/**
 * Printed values of the running code. Output events may arrive after the run's response:
 * those of the last finished run are put before its value or error, in order.
 */
export function printed(state: ShellTabState, runId: string, values: ShellValue[]): ShellTabState {
  const entries = values.map((value) => ({ kind: 'print', text: value.text }) as const)
  if (state.run?.id === runId) return appendConsole(state, entries)
  if (state.lastRun?.id === runId) {
    return appendConsole(state, entries, MAX_CONSOLE_LINES, state.lastRun.tailEntryId)
  }
  return state
}

/** The run ended: no run in progress, its late prints go before the entries added next. */
function endRun(state: ShellTabState, runId: string): ShellTabState {
  return { ...state, run: null, lastRun: { id: runId, tailEntryId: state.nextEntryId } }
}

/** A notice from the session (the process was restarted…). */
export function noticeReceived(state: ShellTabState, code: string): ShellTabState {
  // Notice codes carry their namespace (`shell:notice.restarted`).
  const key = code.startsWith('shell:') ? code.slice('shell:'.length) : code
  const next = appendConsole(state, [{ kind: 'notice', notice: { key } }])
  if (code === SHELL_NOTICES.restarted && state.status !== 'running') {
    return { ...next, status: 'ready' }
  }
  return next
}

/** Terminal colour codes (mongosh colours the code frame of syntax errors). */
const ANSI_ESCAPES = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g')

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPES, '')
}

/** The console form of a runtime error: Mongrove's own are translated, others are not. */
export function consoleError(error: ShellError): ConsoleError {
  if (error.mongroveCode) {
    return { name: '', message: error.message, key: error.mongroveCode }
  }
  return { name: error.name, message: stripAnsi(error.message).replace(/\s+$/, '') }
}

/** The status after a failed run. */
function statusAfterError(error: ShellError): ShellStatus {
  if (error.mongroveCode === SHELL_ERROR_CODES.interrupted) return 'stopped'
  return 'ready'
}

/**
 * The response of the running code: the value goes to the console, and a document or cursor
 * result opens "Result N" (shown at once).
 */
export function finishRun(
  state: ShellTabState,
  runId: string,
  code: string,
  response: ShellEvaluateResponse
): ShellTabState {
  if (state.run?.id !== runId || state.run.kind !== 'code') return state
  const done = endRun(state, runId)
  if (!response.ok) {
    return {
      ...appendConsole(done, [{ kind: 'error', error: consoleError(response.error) }]),
      status: statusAfterError(response.error)
    }
  }
  const value = response.value
  let next: ShellTabState = { ...done, status: 'ready' }
  if (!value) return next
  next = appendConsole(next, [{ kind: 'result', text: value.text }])
  if (value.truncated) {
    next = appendConsole(next, [{ kind: 'notice', notice: { key: 'notice.truncated' } }])
  }
  const documents = resultDocuments(value)
  if (!documents || !value.ejson) return next
  const runCount = next.runCount + 1
  const result: ShellResult = {
    id: `result-${runCount}`,
    number: 1,
    operation: operationName(code, value.type),
    type: value.type,
    documents,
    ejson: value.ejson,
    firstIndex: 0,
    durationMs: response.durationMs,
    hasMore: value.hasMore === true,
    canFetchMore: value.hasMore === true,
    loadingMore: false,
    viewMode: next.viewMode
  }
  return { ...next, runCount, results: [result], activeOutput: result.id }
}

/** The response of `it`: the result shows the next batch instead of the current one. */
export function finishMore(
  state: ShellTabState,
  runId: string,
  response: ShellEvaluateResponse
): ShellTabState {
  const run = state.run
  if (run?.id !== runId || run.kind !== 'more') return state
  const done: ShellTabState = {
    ...endRun(state, runId),
    results: state.results.map((r) => (r.id === run.resultId ? { ...r, loadingMore: false } : r))
  }
  if (!response.ok) {
    return {
      ...appendConsole(done, [{ kind: 'error', error: consoleError(response.error) }]),
      status: statusAfterError(response.error)
    }
  }
  const value = response.value
  const documents = value ? resultDocuments(value) : null
  return {
    ...done,
    status: 'ready',
    results: done.results.map((r) => {
      if (r.id !== run.resultId) return r
      if (!value || !documents || !value.ejson) return { ...r, hasMore: false }
      return {
        ...r,
        documents,
        ejson: value.ejson,
        firstIndex: r.firstIndex + r.documents.length,
        durationMs: response.durationMs,
        hasMore: value.hasMore === true
      }
    })
  }
}

/** The run could not be sent (session gone, busy, process not running). */
export function runFailed(
  state: ShellTabState,
  runId: string,
  error: OperationError
): ShellTabState {
  if (state.run?.id !== runId) return state
  const done: ShellTabState = {
    ...endRun(state, runId),
    results: state.results.map((r) => (r.loadingMore ? { ...r, loadingMore: false } : r))
  }
  const withError = appendConsole(done, [
    { kind: 'error', error: { name: '', message: error.message, key: error.code } }
  ])
  if (error.code === SHELL_ERROR_CODES.notFound) {
    return { ...withError, status: 'error', session: null, startError: error }
  }
  if (SHELL_START_ERROR_CODES.includes(error.code)) return { ...withError, status: 'crashed' }
  return { ...withError, status: 'ready' }
}

// ---------------------------------------------------------------------------------------
// Run scope and safety

export type RunScope = 'all' | 'selection' | 'line'

/** Can a run start now? */
export function canRun(state: ShellTabState): boolean {
  return (
    state.session !== null &&
    state.run === null &&
    (state.status === 'ready' || state.status === 'stopped' || state.status === 'crashed')
  )
}

export interface DestructiveConfirmation {
  calls: DestructiveCall[]
  /** The database name must be typed (connection with typed confirmation). */
  typed: boolean
}

/** What to confirm before running `code`; null when it has no destructive call. */
export function destructiveConfirmation(
  code: string,
  typedConfirmation: boolean
): DestructiveConfirmation | null {
  const calls = findDestructiveCalls(code)
  return calls.length > 0 ? { calls, typed: typedConfirmation } : null
}

// ---------------------------------------------------------------------------------------
// Snapshots (session restore, tabs dragged between windows)

export interface ShellTabSnapshot {
  text: string
  outputSize: number | null
  /** Absent in older snapshots. */
  scriptId?: string | null
}

/** Longest editor text kept in a snapshot (the script limit). */
const MAX_SNAPSHOT_TEXT = 1_000_000

export function toShellTabSnapshot(state: ShellTabState): ShellTabSnapshot {
  return { text: state.text, outputSize: state.outputSize, scriptId: state.scriptId }
}

/** A tab state from a (validated) snapshot: no session yet, marked as restored. */
export function fromShellTabSnapshot(value: unknown): ShellTabState {
  const record =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  const text =
    typeof record['text'] === 'string' && record['text'].length <= MAX_SNAPSHOT_TEXT
      ? record['text']
      : ''
  const size = record['outputSize']
  const outputSize =
    typeof size === 'number' && Number.isFinite(size) && size >= MIN_OUTPUT_SIZE
      ? Math.round(size)
      : null
  const script = record['scriptId']
  const scriptId =
    typeof script === 'string' && script !== '' && script.length <= 128 ? script : null
  return { ...createShellTabState(text), outputSize, restored: true, scriptId }
}
