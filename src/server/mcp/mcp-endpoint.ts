import type { IncomingMessage, ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createPrincipal, type McpTokenRestriction } from '../../main/services/mcp/access'
import { createMcpServer } from '../../main/services/mcp/mcp-server'
import {
  DEFAULT_MCP_LIMITS,
  McpCallLimiter,
  type McpCaller,
  type McpLimits,
  type McpRuntime,
  type McpTrustStore
} from '../../main/services/mcp/types'
import type { ConnectionStore } from '../../main/services/connections/connection-store'
import type { AccessStore } from '../access/access-store'
import type { ServerConfig } from '../config'
import type { SharedConnections } from '../connections/shared-connections'
import { BodyTooLargeError, readBody } from '../http/request'
import type { McpBearer, McpCredentialStore } from './auth/credential-store'
import { mcpResourceUrl, protectedResourceMetadataUrl } from './auth/oauth-routes'
import type { McpAuditLog } from './audit-log'
import type { McpConfirmBroker } from './confirm-broker'
import type { McpSwitch } from './mcp-switch'

/** Largest JSON-RPC request body accepted on `/mcp`. */
export const MCP_MAX_BODY = 4 * 1024 * 1024
const MAX_CLIENT_LABEL = 100

export interface McpEndpointDeps {
  config: Pick<ServerConfig, 'publicUrl'>
  version: string
  mcpSwitch: McpSwitch
  credentials: McpCredentialStore
  access: AccessStore
  store: ConnectionStore
  shared: SharedConnections
  broker: McpConfirmBroker
  audit: McpAuditLog
  trust: McpTrustStore
  limits?: McpLimits
  /** Caps concurrent tool calls per credential and in total (default: 4 and 32). */
  calls?: McpCallLimiter
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.setHeader('Cache-Control', 'no-store')
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
  response.end(JSON.stringify(body))
}

/** A JSON-RPC error without an id (transport-level failures). */
function rpcError(code: number, message: string): unknown {
  return { jsonrpc: '2.0', error: { code, message }, id: null }
}

function bearerOf(request: IncomingMessage): string | null {
  const header = request.headers.authorization
  if (typeof header !== 'string') return null
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{1,512})\s*$/i.exec(header)
  return match?.[1] ?? null
}

/** `clientInfo` of an `initialize` request, as "name version". */
function clientInfoOf(body: unknown): string | null {
  const messages = Array.isArray(body) ? (body as unknown[]) : [body]
  for (const message of messages) {
    const m = message as { method?: unknown; params?: { clientInfo?: unknown } } | null
    if (m?.method !== 'initialize') continue
    const info = m.params?.clientInfo as { name?: unknown; version?: unknown } | undefined
    if (typeof info?.name !== 'string' || info.name.trim() === '') continue
    const version = typeof info.version === 'string' ? ` ${info.version}` : ''
    return `${info.name}${version}`.replace(/[\r\n\t]/g, ' ').slice(0, MAX_CLIENT_LABEL)
  }
  return null
}

/** The product of a User-Agent header (first token). */
function userAgentProduct(request: IncomingMessage): string | null {
  const ua = request.headers['user-agent']
  const first = typeof ua === 'string' ? ua.trim().split(/\s+/)[0] : undefined
  return first ? first.slice(0, MAX_CLIENT_LABEL) : null
}

/**
 * The `/mcp` endpoint of server mode (features/mcp-server.md, "Server mode"): Streamable HTTP,
 * stateless (a new MCP server per request, as the SDK recommends without sessions), JSON
 * responses. Every request needs `Authorization: Bearer <token>` (OAuth access token bound to
 * this resource, or a personal access token); otherwise `401` with `WWW-Authenticate`
 * pointing to the protected resource metadata. Tool calls act as the token's user and are
 * re-authorised on every call.
 */
export function createMcpEndpoint(
  deps: McpEndpointDeps
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  const resource = mcpResourceUrl(deps.config)
  const challenge = (error?: string): Record<string, string> => ({
    'WWW-Authenticate':
      `Bearer resource_metadata="${protectedResourceMetadataUrl(deps.config)}"` +
      (error ? `, error="${error}"` : '')
  })
  /** The client each credential last reported in `initialize` (stateless: later calls don't). */
  const clientNames = new Map<string, string>()
  const calls = deps.calls ?? new McpCallLimiter()

  return async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    if (!deps.mcpSwitch.enabled) {
      return sendJson(response, 503, rpcError(-32000, 'MCP is turned off on this Mongrove server'))
    }
    const token = bearerOf(request)
    if (token === null) {
      return sendJson(
        response,
        401,
        rpcError(-32001, 'Unauthorized: a bearer token is required'),
        challenge()
      )
    }
    // Several replicas: a token issued on another one is known at once.
    await deps.credentials.sync()
    const bearer = deps.credentials.authenticate(token, resource)
    if (!bearer) {
      return sendJson(
        response,
        401,
        rpcError(-32001, 'Unauthorized: the token is invalid, expired or revoked'),
        challenge('invalid_token')
      )
    }
    if (request.method !== 'POST') {
      // Stateless server: no SSE stream to open (GET) and no session to end (DELETE).
      response.setHeader('Allow', 'POST')
      return sendJson(response, 405, rpcError(-32000, 'Method not allowed'))
    }

    let body: unknown
    try {
      body = JSON.parse(await readBody(request, MCP_MAX_BODY))
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        return sendJson(response, 413, rpcError(-32600, 'Request too large'))
      }
      return sendJson(response, 400, rpcError(-32700, 'Parse error'))
    }

    const reported = clientInfoOf(body)
    if (reported !== null) clientNames.set(bearer.credentialId, reported)
    const client =
      clientNames.get(bearer.credentialId) ??
      (bearer.kind === 'oauth' ? bearer.clientName : null) ??
      userAgentProduct(request) ??
      'MCP client'
    deps.credentials.recordUse(bearer, client)

    const runtime = runtimeFor(deps, token, resource, bearer, client, calls)
    const server = createMcpServer(runtime, deps.version)
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    response.on('close', () => {
      void transport.close()
      void server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(request, response, body)
  }
}

/** The runtime of one request: everything is looked up again on every tool call. */
function runtimeFor(
  deps: McpEndpointDeps,
  token: string,
  resource: string,
  bearer: McpBearer,
  client: string,
  calls: McpCallLimiter
): McpRuntime {
  const caller: McpCaller = {
    sub: bearer.sub,
    client,
    tokenKind: bearer.kind,
    trustKey: `${bearer.sub}\u0000${bearer.kind}:${bearer.clientId ?? bearer.credentialId}`,
    credentialId: bearer.credentialId,
    clientId: bearer.clientId ?? null,
    limitKey: `${bearer.kind}:${bearer.credentialId}`
  }
  const restriction = (): McpTokenRestriction | null => {
    if (!deps.mcpSwitch.enabled) return null
    const live = deps.credentials.authenticate(token, resource)
    return live ? { connectionIds: live.connectionIds, readOnly: live.readOnly } : null
  }
  return {
    principal: createPrincipal(
      caller,
      () => deps.store.list(),
      (connectionId) => deps.access.accessFor(bearer.sub, connectionId),
      restriction
    ),
    clients: {
      client: (connectionId) => deps.shared.serviceClient(connectionId),
      config: (connectionId) => deps.store.require(connectionId)
    },
    confirm: deps.broker,
    audit: deps.audit,
    trust: deps.trust,
    limits: deps.limits ?? DEFAULT_MCP_LIMITS,
    calls
  }
}
