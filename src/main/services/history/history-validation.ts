import type { Environment } from '@shared/types/connection'
import {
  HISTORY_ENTRY_TYPES,
  HISTORY_MCP_OUTCOMES,
  HISTORY_OUTCOMES,
  MAX_HISTORY_ERROR_LENGTH,
  MAX_HISTORY_FIELD_LENGTH,
  MAX_HISTORY_ID_LENGTH,
  MAX_HISTORY_NOTE_LENGTH,
  type HistoryEntry,
  type HistoryEntryType,
  type HistoryError,
  type HistoryMcpCall,
  type HistoryOutcome,
  type NewHistoryEntry
} from '@shared/types/history'
import type { QueryText } from '@shared/types/query'
import { isPlainObject } from '../settings/settings-validation'

const ENVIRONMENTS: readonly Environment[] = ['production', 'test', 'development', 'none']
/** Database / collection / connection names (MongoDB names are far shorter). */
const MAX_NAME_LENGTH = 1024

function isString(value: unknown, max: number, allowEmpty = true): value is string {
  return typeof value === 'string' && value.length <= max && (allowEmpty || value.length > 0)
}

function nullableString(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null
  return isString(value, max) ? value : undefined
}

function nonNegativeOrNull(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** A query as typed (shell syntax texts, skip and limit), or null when invalid. */
export function sanitizeQueryText(raw: unknown, max = MAX_HISTORY_FIELD_LENGTH): QueryText | null {
  if (!isPlainObject(raw)) return null
  const { filter, projection, sort, skip, limit } = raw
  if (!isString(filter, max) || !isString(projection, max) || !isString(sort, max)) return null
  if (!isCount(skip) || !isCount(limit)) return null
  return { filter, projection, sort, skip, limit }
}

function sanitizeError(raw: unknown): HistoryError | null | undefined {
  if (raw === null || raw === undefined) return null
  if (!isPlainObject(raw)) return undefined
  const { code, message } = raw
  if (!isString(code, 200, false) || typeof message !== 'string') return undefined
  return { code, message: message.slice(0, MAX_HISTORY_ERROR_LENGTH) }
}

/** The MCP part of a `mcp` entry, or null when invalid. */
function sanitizeMcpCall(raw: unknown): HistoryMcpCall | null {
  if (!isPlainObject(raw)) return null
  const { client, tool, outcome, resultBytes } = raw
  if (!isString(client, 200, false) || !isString(tool, 100, false)) return null
  if (!(HISTORY_MCP_OUTCOMES as readonly unknown[]).includes(outcome)) return null
  if (!isCount(resultBytes)) return null
  return { client, tool, outcome: outcome as HistoryMcpCall['outcome'], resultBytes }
}

/** The fields reported by the renderer (`history:add`), or null when anything is invalid. */
export function sanitizeNewHistoryEntry(raw: unknown): NewHistoryEntry | null {
  if (!isPlainObject(raw)) return null
  const type = raw['type']
  const outcome = raw['outcome']
  const environment = raw['environment'] ?? 'none'
  if (!(HISTORY_ENTRY_TYPES as readonly unknown[]).includes(type)) return null
  if (!(HISTORY_OUTCOMES as readonly unknown[]).includes(outcome)) return null
  if (!(ENVIRONMENTS as readonly unknown[]).includes(environment)) return null
  const connectionId = raw['connectionId']
  const connectionName = raw['connectionName']
  if (!isString(connectionId, MAX_HISTORY_ID_LENGTH, false)) return null
  if (!isString(connectionName, MAX_NAME_LENGTH)) return null
  const database = nullableString(raw['database'], MAX_NAME_LENGTH)
  const collection = nullableString(raw['collection'], MAX_NAME_LENGTH)
  const text = nullableString(raw['text'], MAX_HISTORY_FIELD_LENGTH)
  const durationMs = nonNegativeOrNull(raw['durationMs'])
  const resultCount = nonNegativeOrNull(raw['resultCount'])
  const error = sanitizeError(raw['error'])
  if (
    database === undefined ||
    collection === undefined ||
    text === undefined ||
    durationMs === undefined ||
    resultCount === undefined ||
    error === undefined
  ) {
    return null
  }
  let query: QueryText | null = null
  if (raw['query'] !== null && raw['query'] !== undefined) {
    query = sanitizeQueryText(raw['query'])
    if (query === null) return null
  }
  if (query === null && text === null) return null
  let mcp: HistoryMcpCall | undefined
  if (type === 'mcp') {
    const parsed = sanitizeMcpCall(raw['mcp'])
    if (parsed === null) return null
    mcp = parsed
  }
  return {
    ...(mcp ? { mcp } : {}),
    type: type as HistoryEntryType,
    connectionId,
    connectionName,
    environment: environment as Environment,
    database,
    collection,
    query,
    text,
    durationMs,
    resultCount: resultCount === null ? null : Math.floor(resultCount),
    hasMore: raw['hasMore'] === true,
    outcome: outcome as HistoryOutcome,
    error: outcome === 'error' ? error : null
  }
}

export function isValidTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value))
}

/** A whole stored or imported entry, or null when anything is invalid. */
export function sanitizeHistoryEntry(raw: unknown): HistoryEntry | null {
  if (!isPlainObject(raw)) return null
  const base = sanitizeNewHistoryEntry(raw)
  if (base === null) return null
  const id = raw['id']
  const at = raw['at']
  if (!isString(id, MAX_HISTORY_ID_LENGTH, false) || !isValidTimestamp(at)) return null
  const note = nullableString(raw['note'], MAX_HISTORY_NOTE_LENGTH)
  const savedQueryId = nullableString(raw['savedQueryId'], MAX_HISTORY_ID_LENGTH)
  return {
    id,
    at: new Date(at).toISOString(),
    ...base,
    note: note === undefined || note === '' ? null : note,
    savedQueryId: savedQueryId === undefined || savedQueryId === '' ? null : savedQueryId
  }
}
