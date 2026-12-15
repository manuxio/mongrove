/**
 * Pure helpers of Administration › MCP: the rows of "Tokens and clients" and the activity
 * filters.
 */
import type {
  McpActivityEntry,
  McpActivityQuery,
  McpCallOutcome,
  McpCredentialsOverview
} from '@shared/types/mcp'

/** Every tool, in the order of features/mcp-server.md (for the activity filter). */
export const MCP_TOOL_NAMES = [
  'list_connections',
  'list_databases',
  'list_collections',
  'collection_schema',
  'find',
  'count',
  'aggregate',
  'explain',
  'list_indexes',
  'server_status',
  'insert_documents',
  'update_documents',
  'delete_documents',
  'create_index'
] as const

export const MCP_OUTCOMES: readonly McpCallOutcome[] = ['ok', 'error', 'denied', 'timeout']

/** One row of "Tokens and clients": a personal token or an OAuth grant. */
export interface CredentialRow {
  kind: 'token' | 'grant'
  id: string
  sub: string
  name: string
  createdAt: string
  expiresAt: string | null
  lastUsedAt: string | null
}

/** Tokens and grants together, by user then newest first. */
export function credentialRows(overview: McpCredentialsOverview): CredentialRow[] {
  const rows: CredentialRow[] = [
    ...overview.tokens.map((token) => ({
      kind: 'token' as const,
      id: token.id,
      sub: token.sub,
      name: token.name,
      createdAt: token.createdAt,
      expiresAt: token.expiresAt,
      lastUsedAt: token.lastUsedAt
    })),
    ...overview.grants.map((grant) => ({
      kind: 'grant' as const,
      id: grant.id,
      sub: grant.sub,
      name: grant.clientName,
      createdAt: grant.createdAt,
      expiresAt: null,
      lastUsedAt: grant.lastUsedAt
    }))
  ]
  return rows.sort(
    (a, b) => (a.sub < b.sub ? -1 : a.sub > b.sub ? 1 : 0) || (a.createdAt < b.createdAt ? 1 : -1)
  )
}

export interface ActivityFilters {
  sub: string
  tool: string
  outcome: McpCallOutcome | 'all'
}

export const ACTIVITY_LIMIT = 200

/** The `mcp:listActivity` request of the filters (empty ones left out). */
export function activityQuery(filters: ActivityFilters): McpActivityQuery {
  const query: McpActivityQuery = { limit: ACTIVITY_LIMIT }
  const sub = filters.sub.trim()
  if (sub !== '') query.sub = sub
  if (filters.tool !== '') query.tool = filters.tool
  if (filters.outcome !== 'all') query.outcome = filters.outcome
  return query
}

/** `connection / database / collection`, skipping what the call did not name. */
export function activityTarget(
  entry: Pick<McpActivityEntry, 'connectionId' | 'database' | 'collection'>,
  connectionName: (id: string) => string
): string {
  const parts: string[] = []
  if (entry.connectionId !== null) parts.push(connectionName(entry.connectionId))
  if (entry.database !== null) parts.push(entry.database)
  if (entry.collection !== null) parts.push(entry.collection)
  return parts.join(' › ')
}
