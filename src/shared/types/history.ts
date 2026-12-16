import type { Environment } from './connection'
import type { QueryText } from './query'

/**
 * Query history (PROJECT.md §7, features/query-history.md). Entries are plain JSON: query
 * texts exactly as typed (shell syntax), never connection strings, hosts or credentials.
 */

/**
 * What an entry records. Only `find`, `count` and `explain` are recorded today; the other
 * types are reserved for the aggregation editor, SmartShell, bulk changes and import/export.
 */
export const HISTORY_ENTRY_TYPES = [
  'find',
  'count',
  'explain',
  'aggregate',
  'shell',
  'bulk',
  'export',
  'import',
  /** A call by an MCP client (features/mcp-server.md, "Activity"), recorded by main. */
  'mcp'
] as const
export type HistoryEntryType = (typeof HISTORY_ENTRY_TYPES)[number]

export const HISTORY_OUTCOMES = ['success', 'error'] as const
export type HistoryOutcome = (typeof HISTORY_OUTCOMES)[number]

/** Error of a failed run: an i18n code and, for server errors, the server's message. */
export interface HistoryError {
  code: string
  message: string
}

export interface HistoryEntry {
  /** Assigned by main. */
  id: string
  /** When it ran (ISO 8601, assigned by main). */
  at: string
  type: HistoryEntryType
  connectionId: string
  /** Connection name when it ran (the connection may be renamed or deleted later). */
  connectionName: string
  environment: Environment
  database: string | null
  collection: string | null
  /** find / count / explain: the fields as typed. */
  query: QueryText | null
  /** Other types: pipeline, script or command text (shell syntax). */
  text: string | null
  durationMs: number | null
  /** Documents returned (find: the first page) or counted. */
  resultCount: number | null
  /** True when more documents exist after `resultCount` (find with more pages). */
  hasMore: boolean
  outcome: HistoryOutcome
  error: HistoryError | null
  /** The user's note. */
  note: string | null
  /** Saved query created from this entry (star), if any. */
  savedQueryId: string | null
  /** Type `mcp` only: who called which tool, and how it ended. */
  mcp?: HistoryMcpCall
}

/** Outcome of an MCP call, as in the MCP activity log. */
export const HISTORY_MCP_OUTCOMES = ['ok', 'error', 'denied', 'timeout'] as const

export interface HistoryMcpCall {
  /** MCP client name as reported, e.g. "Claude Code". */
  client: string
  tool: string
  outcome: (typeof HISTORY_MCP_OUTCOMES)[number]
  /** Size of the result sent to the client, in bytes. */
  resultBytes: number
}

/** `history:add`: what the renderer reports; id, time, note and star are set by main. */
export type NewHistoryEntry = Omit<HistoryEntry, 'id' | 'at' | 'note' | 'savedQueryId'>

/** `history:update`: fields left out are kept; null clears. */
export interface UpdateHistoryEntryRequest {
  id: string
  note?: string | null
  savedQueryId?: string | null
}

export interface RemoveHistoryEntriesRequest {
  ids: string[]
}

/** `history:import`: entries of an exported file (validated one by one by main). */
export interface ImportHistoryRequest {
  entries: unknown[]
}

export interface ImportHistoryResponse {
  imported: number
  /** Invalid entries and entries already present (same id). */
  skipped: number
}

/** `history:changed`, sent to every window (server mode: to the user's own tabs). */
export type HistoryChange =
  | { kind: 'added'; entry: HistoryEntry }
  | { kind: 'updated'; entry: HistoryEntry }
  | { kind: 'removed'; ids: string[] }
  /** Many entries changed (clear, import, limit): reload the list. */
  | { kind: 'reset' }

/** Shape of an exported history file. */
export const HISTORY_EXPORT_FORMAT = 'mongrove-history'
export const HISTORY_EXPORT_VERSION = 1

export interface HistoryExportFile {
  format: typeof HISTORY_EXPORT_FORMAT
  version: typeof HISTORY_EXPORT_VERSION
  exportedAt: string
  entries: HistoryEntry[]
}

/** Settings › Queries › History limit choices (entries kept, newest first). */
export const HISTORY_LIMITS = [100, 500, 1000, 5000, 10000] as const
export const DEFAULT_HISTORY_LIMIT = 1000
export const MAX_HISTORY_LIMIT = 10000

/** Upper bounds that keep the history file small and payloads safe. */
export const MAX_HISTORY_FIELD_LENGTH = 100_000
export const MAX_HISTORY_NOTE_LENGTH = 2000
export const MAX_HISTORY_ERROR_LENGTH = 4000
export const MAX_HISTORY_ID_LENGTH = 128
