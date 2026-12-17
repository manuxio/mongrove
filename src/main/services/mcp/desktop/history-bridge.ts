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
 * Connection id of the history entries of calls that name no saved connection (such as
 * `list_connections`, or an unknown connection): every call is recorded.
 */
export const MCP_NO_CONNECTION_ID = 'mcp'
const MCP_NO_CONNECTION_NAME = 'MCP'

/** The audit details appended to the arguments: hashes of the full arguments and operation. */
function auditSuffix(entry: McpActivityEntry): string {
  const lines: string[] = []
  if (entry.argsHash !== undefined) {
    lines.push(`// arguments: sha256 ${entry.argsHash} (${entry.argsLength ?? 0} characters)`)
  }
  if (entry.operationHash !== undefined) {
    lines.push(
      `// confirmed operation: sha256 ${entry.operationHash} (${entry.operationLength ?? 0} characters)`
    )
  }
  return lines.length > 0 ? `\n${lines.join('\n')}` : ''
}

/**
 * Records MCP calls in the query history with type `mcp` (features/mcp-server.md,
 * "Activity"): client (as the client reported it), tool, arguments (cut to 500 characters
 * by the core, with the SHA-256 of the full arguments and of the confirmed operation),
 * duration, result size and outcome. Calls that name no saved connection are recorded
 * under `MCP_NO_CONNECTION_ID`.
 */
export function historyAuditSink(
  history: HistoryLike,
  configs: () => readonly ConnectionConfig[]
): McpAuditSink {
  return {
    record(entry: McpActivityEntry): void {
      const config =
        entry.connectionId === null ? undefined : resolve(configs(), entry.connectionId)
      const ok = entry.outcome === 'ok'
      history.add({
        type: 'mcp',
        connectionId: config?.id ?? MCP_NO_CONNECTION_ID,
        connectionName: config?.name ?? MCP_NO_CONNECTION_NAME,
        environment: config?.appearance.environment ?? 'none',
        // An unknown connection's database and collection names are the client's text.
        database: config ? entry.database : null,
        collection: config ? entry.collection : null,
        query: null,
        text: `${entry.tool} ${entry.args}${auditSuffix(entry)}`,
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
