/**
 * Builds an `McpServer` (official SDK) with Mongrove's tools for one runtime (one caller).
 * Every call: effective access re-checked → arguments parsed and guarded → database scope
 * checked → MongoDB → result within the limits; errors become MCP tool errors with safe
 * English messages; each call is recorded by the audit sink.
 */
import { createHash } from 'node:crypto'
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { ErrorCode, McpError, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { MongoError, MongoServerError, type Db, type MongoClient } from 'mongodb'
import type { z } from 'zod'
import {
  MCP_CONFIRM_TIMEOUT_MS,
  MCP_TRUST_MAX_AFFECTED,
  MCP_TRUST_MS,
  isDatabaseExposed,
  type McpActivityEntry,
  type McpCallOutcome
} from '@shared/types/mcp'
import type { ConnectionConfig } from '@shared/types/connection'
import { IpcRequestError } from '../../ipc/errors'
import { MCP_MESSAGES, McpToolError } from './errors'
import { byteLength } from './ejson'
import { sanitizeMessage } from './sanitize'
import {
  COLLECTION_SCHEMA_TOOL,
  MCP_HISTORY_TOOLS,
  MCP_TOOLS,
  type McpToolDefinition,
  type ToolContext
} from './tools'
import type { McpAccess, McpRuntime } from './types'

export const MCP_SERVER_NAME = 'mongrove'

const INSTRUCTIONS =
  'Mongrove gives access to MongoDB connections chosen by the user. Start with ' +
  'list_connections, then list_databases and list_collections. Arguments and results are ' +
  'Extended JSON. Writes (insert_documents, update_documents, delete_documents, create_index) ' +
  'are confirmed by the user in Mongrove and may be denied.'

const MAX_ARGS_TEXT = 500
const MAX_TIME_MS_EXPIRED = 50

function argsText(args: unknown): string {
  try {
    return JSON.stringify(args) ?? ''
  } catch {
    return ''
  }
}

function summarizeArgs(text: string): string {
  return text.length > MAX_ARGS_TEXT ? `${text.slice(0, MAX_ARGS_TEXT - 1)}…` : text
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function stringArg(args: unknown, key: string): string | null {
  const value = (args as Record<string, unknown> | undefined)?.[key]
  return typeof value === 'string' ? value : null
}

/** A safe message for any error thrown by a tool. */
function errorOf(
  error: unknown,
  config: ConnectionConfig | undefined
): { message: string; outcome: Exclude<McpCallOutcome, 'ok'> } {
  if (error instanceof McpToolError) {
    return { message: sanitizeMessage(error.message, config), outcome: error.outcome }
  }
  if (error instanceof MongoServerError) {
    if (error.code === MAX_TIME_MS_EXPIRED || error.codeName === 'MaxTimeMSExpired') {
      return { message: MCP_MESSAGES.timeout, outcome: 'timeout' }
    }
    return {
      message: sanitizeMessage(`MongoDB error: ${error.errmsg ?? error.message}`, config),
      outcome: 'error'
    }
  }
  if (error instanceof MongoError) {
    return { message: sanitizeMessage(`MongoDB error: ${error.message}`, config), outcome: 'error' }
  }
  if (error instanceof IpcRequestError) {
    return {
      message: sanitizeMessage(`${error.message} (${error.code.replace(/^errors:/, '')})`, config),
      outcome: 'error'
    }
  }
  console.error('[mcp] tool failed', error)
  return { message: 'internal error', outcome: 'error' }
}

/** What one call recorded for the audit (the operation the user confirmed). */
interface CallState {
  confirmedOperation: string | null
}

/** The tool context of one runtime. */
export function createToolContext(
  runtime: McpRuntime,
  state: CallState = { confirmedOperation: null }
): ToolContext {
  const { principal } = runtime
  const access = (connection: string): McpAccess => {
    const byId = principal.effectiveAccess(connection)
    if (byId) return byId
    // Exact (unique) name of an exposed connection.
    const named = principal
      .connectionIds()
      .map((id) => principal.effectiveAccess(id))
      .filter((a): a is McpAccess => a !== null && a.name === connection)
    if (named.length === 1 && named[0]) return named[0]
    throw new McpToolError(MCP_MESSAGES.connectionNotFound)
  }
  const client = (current: McpAccess): Promise<MongoClient> =>
    runtime.clients.client(current.connectionId)
  return {
    runtime,
    access,
    client,
    async database(current: McpAccess, name: string): Promise<Db> {
      if (!isDatabaseExposed(current.databases, name)) {
        throw new McpToolError(MCP_MESSAGES.databaseNotFound)
      }
      return (await client(current)).db(name)
    },
    readPreference: (current) => runtime.clients.config(current.connectionId).readPreference,
    async confirmWrite(tool, current, question): Promise<void> {
      // Access may have changed while counting: check again right before asking.
      const fresh = principal.effectiveAccess(current.connectionId)
      if (fresh?.level !== 'readwrite') throw new McpToolError(MCP_MESSAGES.readOnly)
      if (!fresh.confirmWrites) return
      const { operation, trustable, ...rest } = question
      // Never cut: an operation that cannot be shown in full is refused without asking.
      if (operation === null) throw new McpToolError(MCP_MESSAGES.operationTooLarge, 'denied')
      const caller = principal.caller
      const scope = {
        tool,
        connectionId: fresh.connectionId,
        database: question.database,
        collection: question.collection
      }
      const canTrust =
        fresh.environment !== 'production' &&
        trustable &&
        (question.affected === null || question.affected <= MCP_TRUST_MAX_AFFECTED)
      if (canTrust && runtime.trust.isTrusted(caller, scope)) {
        state.confirmedOperation = operation
        return
      }
      const result = await runtime.confirm.confirm(
        {
          ...rest,
          operation,
          client: caller.client,
          tool,
          connectionId: fresh.connectionId,
          connectionName: fresh.name,
          environment: fresh.environment,
          color: fresh.color,
          canTrust
        },
        caller
      )
      switch (result.outcome) {
        case 'allowed':
          if (result.trust && canTrust) {
            runtime.trust.trust(caller, scope, MCP_TRUST_MS)
          }
          // The answer took time: the access must still allow the write.
          if (principal.effectiveAccess(fresh.connectionId)?.level !== 'readwrite') {
            throw new McpToolError(MCP_MESSAGES.readOnly)
          }
          state.confirmedOperation = operation
          return
        case 'timeout':
          throw new McpToolError(MCP_MESSAGES.deniedTimeout, 'timeout')
        case 'noSession':
          throw new McpToolError(MCP_MESSAGES.deniedNoSession, 'denied')
        case 'denied':
          throw new McpToolError(MCP_MESSAGES.deniedByUser, 'denied')
      }
    }
  }
}

/** Runs one tool call with error handling and audit. */
export async function runTool<S extends z.ZodRawShape>(
  runtime: McpRuntime,
  tool: McpToolDefinition<S>,
  args: z.infer<z.ZodObject<S>>
): Promise<CallToolResult> {
  const now = runtime.now ?? (() => Date.now())
  const started = now()
  const state: CallState = { confirmedOperation: null }
  const ctx = createToolContext(runtime, state)
  const callerNow = runtime.principal.caller
  const release = runtime.calls
    ? runtime.calls.tryAcquire(callerNow.limitKey ?? callerNow.trustKey)
    : () => undefined
  let text: string
  let outcome: McpCallOutcome = 'ok'
  let errorMessage: string | undefined
  try {
    if (release === null) throw new McpToolError(MCP_MESSAGES.tooManyCalls)
    text = await tool.run(args, ctx)
  } catch (error) {
    const connection = stringArg(args, 'connection')
    let config: ConnectionConfig | undefined
    try {
      const id = connection ? ctx.access(connection).connectionId : undefined
      config = id ? runtime.clients.config(id) : undefined
    } catch {
      config = undefined
    }
    const failure = errorOf(error, config)
    outcome = failure.outcome
    errorMessage = failure.message
    text = failure.message
  } finally {
    release?.()
  }
  const caller = runtime.principal.caller
  const fullArgs = argsText(args)
  const entry: McpActivityEntry = {
    at: new Date(started).toISOString(),
    sub: caller.sub,
    client: caller.client,
    clientSelfReported: true,
    tokenKind: caller.tokenKind,
    credentialId: caller.credentialId ?? null,
    clientId: caller.clientId ?? null,
    tool: tool.name,
    connectionId: stringArg(args, 'connection'),
    database: stringArg(args, 'database'),
    collection: stringArg(args, 'collection'),
    args: summarizeArgs(fullArgs),
    argsHash: sha256(fullArgs),
    argsLength: fullArgs.length,
    durationMs: Math.max(0, Math.round(now() - started)),
    resultBytes: byteLength(text),
    outcome
  }
  if (state.confirmedOperation !== null) {
    entry.operationHash = sha256(state.confirmedOperation)
    entry.operationLength = state.confirmedOperation.length
  }
  if (errorMessage !== undefined) entry.error = errorMessage
  try {
    runtime.audit.record(entry)
  } catch (error) {
    console.error('[mcp] audit failed', error)
  }
  return {
    content: [{ type: 'text', text }],
    ...(outcome === 'ok' ? {} : { isError: true })
  }
}

/** An `McpServer` exposing every tool for `runtime` (one per caller / request). */
export function createMcpServer(runtime: McpRuntime, version: string): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version },
    { instructions: INSTRUCTIONS, capabilities: { tools: {} } }
  )
  const tools = runtime.history ? [...MCP_TOOLS, ...MCP_HISTORY_TOOLS] : MCP_TOOLS
  for (const tool of tools) {
    const definition = tool as unknown as McpToolDefinition
    server.registerTool(
      definition.name,
      {
        description: definition.description,
        inputSchema: definition.input,
        annotations: {
          readOnlyHint: !definition.write,
          destructiveHint:
            definition.name === 'delete_documents' || definition.name === 'update_documents',
          idempotentHint: !definition.write,
          openWorldHint: false
        }
      },
      (args: unknown) => runTool(runtime, definition, args as Record<string, unknown>)
    )
  }
  registerSchemaResource(server, runtime)
  return server
}

/** URI template of the schema resource (features/mcp-server.md, "Resources"). */
export const SCHEMA_RESOURCE_TEMPLATE =
  'mongrove://connections/{connection}/databases/{database}/collections/{collection}/schema'

function templateValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value
  try {
    return decodeURIComponent(raw ?? '')
  } catch {
    return raw ?? ''
  }
}

/**
 * The sampled schema of a collection as a resource, so clients that support resources can
 * attach it. It runs `collection_schema` (same checks, limits and audit); a failure is a
 * JSON-RPC error with the tool's safe message.
 */
function registerSchemaResource(server: McpServer, runtime: McpRuntime): void {
  const tool = COLLECTION_SCHEMA_TOOL as unknown as McpToolDefinition
  server.registerResource(
    'collection_schema',
    new ResourceTemplate(SCHEMA_RESOURCE_TEMPLATE, { list: undefined }),
    {
      title: 'Collection schema',
      description:
        'Field paths and BSON types found in a sample of 100 documents of a collection ' +
        '(connection id from list_connections).',
      mimeType: 'application/json'
    },
    async (uri, variables) => {
      const args = {
        connection: templateValue(variables['connection']),
        database: templateValue(variables['database']),
        collection: templateValue(variables['collection'])
      }
      const result = await runTool(runtime, tool, args)
      const first = result.content[0]
      const text = first?.type === 'text' ? first.text : ''
      if (result.isError) throw new McpError(ErrorCode.InvalidParams, text)
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text }] }
    }
  )
}

/** How long a confirmation may take, plus margin (for HTTP timeouts). */
export const MCP_CALL_TIMEOUT_MS = MCP_CONFIRM_TIMEOUT_MS + 30_000
