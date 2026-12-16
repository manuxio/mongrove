import type { ConnectionConfig } from '@shared/types/connection'
import type { HistoryEntry, NewHistoryEntry } from '@shared/types/history'
import type { McpActivityEntry } from '@shared/types/mcp'
import type { McpAuditSink, McpHistoryItem, McpHistoryPort } from '../types'

/** What the bridge needs from the query history. */
export interface HistoryLike {
  add(entry: NewHistoryEntry): unknown
  list(): HistoryEntry[]
}

/** Query types `query_history` returns (the ones a client can reuse). */
const REUSABLE_TYPES = new Set(['find', 'count', 'explain', 'aggregate'])

/** The saved connection an MCP argument names (id, or exact unique name). */
function resolve(
  configs: readonly ConnectionConfig[],
  connection: string
): ConnectionConfig | undefined {
  const byId = configs.find((config) => config.id === connection)
  if (byId) return byId
  const named = configs.filter((config) => config.name === connection)
  return named.length === 1 ? named[0] : undefined
}

/**
 * Records MCP calls in the query history with type `mcp` (features/mcp-server.md,
 * "Activity"): client, tool, arguments (already cut to 500 characters by the core),
 * duration, result size and outcome. Calls that name no saved connection (such as
 * `list_connections`) have no place in a per-connection history and are not recorded.
 */
export function historyAuditSink(
  history: HistoryLike,
  configs: () => readonly ConnectionConfig[]
): McpAuditSink {
  return {
    record(entry: McpActivityEntry): void {
      if (entry.connectionId === null) return
      const config = resolve(configs(), entry.connectionId)
      if (!config) return
      const ok = entry.outcome === 'ok'
      history.add({
        type: 'mcp',
        connectionId: config.id,
        connectionName: config.name,
        environment: config.appearance.environment,
        database: entry.database,
        collection: entry.collection,
        query: null,
        text: `${entry.tool} ${entry.args}`,
        durationMs: entry.durationMs,
        resultCount: null,
        hasMore: false,
        outcome: ok ? 'success' : 'error',
        error: ok ? null : { code: `mcp.${entry.outcome}`, message: entry.error ?? entry.outcome },
        mcp: {
          client: entry.client,
          tool: entry.tool,
          outcome: entry.outcome,
          resultBytes: entry.resultBytes
        }
      })
    }
  }
}

/** `query_history` from the desktop query history: query texts only, MCP calls excluded. */
export function historyPort(history: Pick<HistoryLike, 'list'>): McpHistoryPort {
  return {
    recent(connectionId, database, collection, limit): McpHistoryItem[] {
      return history
        .list()
        .filter(
          (entry) =>
            entry.connectionId === connectionId &&
            entry.database === database &&
            entry.collection === collection &&
            REUSABLE_TYPES.has(entry.type)
        )
        .slice(0, limit)
        .map((entry) => ({
          at: entry.at,
          type: entry.type,
          query: entry.query,
          text: entry.query ? null : entry.text,
          durationMs: entry.durationMs,
          resultCount: entry.resultCount,
          outcome: entry.outcome
        }))
    }
  }
}
