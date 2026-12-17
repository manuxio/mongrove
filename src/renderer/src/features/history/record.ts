/**
 * Recording helper of the query history (features/query-history.md). Every feature that runs
 * something on a database calls `recordHistory` once the run ends, successful or not:
 * today the query tab (find, count, explain); later the aggregation editor, SmartShell, bulk
 * changes and import/export.
 *
 * Only the query text goes into the history: never connection strings, hosts, user names or
 * passwords. The connection's name and environment are taken from the saved connection.
 */
import type { HistoryEntry, HistoryEntryType, HistoryError } from '@shared/types/history'
import type { QueryText } from '@shared/types/query'
import { useConnectionsStore } from '../connections/store'
import { useSettingsStore } from '../settings/settings-store'

export interface RecordHistoryInput {
  type: HistoryEntryType
  connectionId: string
  database?: string | null
  collection?: string | null
  /** find / count / explain: the fields as typed. */
  query?: QueryText | null
  /** Other types: pipeline, script or command text. */
  text?: string | null
  durationMs?: number | null
  /** Documents returned or counted. */
  resultCount?: number | null
  /** More documents exist after `resultCount`. */
  hasMore?: boolean
  /** Set when the run failed; the outcome is then `error`. */
  error?: HistoryError | null
}

/**
 * Adds an entry to the history shared by every window. Never rejects: a failure to record
 * must not disturb the run (resolves with null).
 */
export async function recordHistory(input: RecordHistoryInput): Promise<HistoryEntry | null> {
  const config = useConnectionsStore
    .getState()
    .saved.find((c) => c.config.id === input.connectionId)?.config
  try {
    return await window.api.history.add({
      type: input.type,
      connectionId: input.connectionId,
      connectionName: config?.name ?? '',
      environment: config?.appearance.environment ?? 'none',
      database: input.database ?? null,
      collection: input.collection ?? null,
      query: input.query ?? null,
      text: input.text ?? null,
      durationMs: input.durationMs ?? null,
      resultCount: input.resultCount ?? null,
      hasMore: input.hasMore ?? false,
      outcome: input.error ? 'error' : 'success',
      error: input.error ?? null
    })
  } catch {
    return null
  }
}

/** Tabs whose next run is the automatic one of opening a collection. */
const openRuns = new Set<string>()

/**
 * Called when a tab is opened from the tree: its automatic first run is not recorded, unless
 * Settings › Queries and results › "Record the automatic run when opening a collection".
 */
export function skipNextRecord(tabId: string): void {
  openRuns.add(tabId)
}

/** True (once) when the tab's current run should not be recorded. */
export function consumeSkipRecord(tabId: string): boolean {
  const openRun = openRuns.delete(tabId)
  if (!openRun) return false
  return useSettingsStore.getState().settings?.query.recordOpenRun !== true
}
