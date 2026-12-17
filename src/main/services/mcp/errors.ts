/**
 * Errors returned to MCP clients. Messages are in English on purpose: they are read by
 * language models and must stay stable (features/mcp-server.md, "Translations"). They never
 * contain hosts, user names, connection strings or the names of hidden databases.
 */
import type { McpCallOutcome } from '@shared/types/mcp'

export class McpToolError extends Error {
  override readonly name = 'McpToolError'

  constructor(
    message: string,
    readonly outcome: Exclude<McpCallOutcome, 'ok'> = 'error'
  ) {
    super(message)
  }
}

export const MCP_MESSAGES = {
  connectionNotFound: 'connection not found or not exposed',
  databaseNotFound: 'database not found or not exposed',
  readOnly:
    'access level too low: this connection is read only for MCP clients (read and write is needed)',
  noDatabaseExposed: 'server_status needs at least one exposed database on this connection',
  deniedByUser: 'denied by the user',
  deniedTimeout: 'denied: no answer within 60 seconds',
  deniedNoSession: 'denied: no Mongrove session open to confirm the write',
  emptyDeleteFilter:
    'delete_documents needs a non-empty filter: deleting every document is refused',
  serverJavaScript:
    'server-side JavaScript is not allowed ($where, $function, $accumulator, Code values)',
  timeout: 'the operation exceeded the time limit (maxTimeMS)',
  operationTooLarge:
    'denied: the operation is too large to be shown in full for confirmation; split it into ' +
    'smaller calls (fewer documents, a shorter filter or update)',
  tooManyCalls: 'too many MCP calls are running at once: wait for them to finish and try again'
} as const
