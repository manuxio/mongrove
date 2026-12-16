import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js'
import type { McpDesktopHub } from './session-hub'

/** The only interface the desktop server listens on. */
export const MCP_HOST = '127.0.0.1'
export const MCP_PATH = '/mcp'
/** Largest JSON-RPC request body. */
export const MCP_DESKTOP_MAX_BODY = 4 * 1024 * 1024
export const DEFAULT_MAX_SESSIONS = 64
/** Sessions without a request for this long are closed (the client starts a new one). */
export const DEFAULT_IDLE_MS = 60 * 60_000

export interface McpHttpServerDeps {
  hub: Pick<McpDesktopHub, 'connect'>
  /** Constant-time check of the bearer token. */
  checkToken: (token: string) => boolean
  maxSessions?: number
  idleMs?: number
  now?: () => number
}

interface HttpSession {
  transport: StreamableHTTPServerTransport
  lastUsed: number
}

class BodyTooLarge extends Error {}

function readBody(request: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > max) {
        reject(new BodyTooLarge())
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): void {
  if (response.headersSent) return
  response.statusCode = status
  response.setHeader('Content-Type', 'application/json')
  response.setHeader('Cache-Control', 'no-store')
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
  response.end(JSON.stringify(body))
}

function rpcError(code: number, message: string): unknown {
  return { jsonrpc: '2.0', error: { code, message }, id: null }
}

function bearerOf(request: IncomingMessage): string | null {
  const header = request.headers.authorization
  if (typeof header !== 'string') return null
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{1,512})\s*$/i.exec(header)
  return match?.[1] ?? null
}

/** `Host` must name the loopback address and our port (DNS rebinding protection). */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  if (typeof host !== 'string') return false
  const value = host.toLowerCase()
  return value === `127.0.0.1:${port}` || value === `localhost:${port}`
}

/**
 * Browsers send `Origin`; MCP clients usually do not. A request with an `Origin` other than
 * this server's own loopback origin is refused, so web pages cannot reach the server.
 */
export function isAllowedOrigin(origin: string | undefined, port: number): boolean {
  if (origin === undefined) return true
  const value = origin.toLowerCase()
  return value === `http://127.0.0.1:${port}` || value === `http://localhost:${port}`
}

/**
 * The desktop MCP server over Streamable HTTP (features/mcp-server.md, "Transports"): bound
 * to 127.0.0.1 only, at `/mcp`, every request with `Authorization: Bearer <token>`, `Host`
 * and `Origin` checked against DNS rebinding. Stateful: `initialize` opens a session (its
 * id in `Mcp-Session-Id`) that carries the client's identity for approval and audit.
 */
export class McpHttpServer {
  private server: Server | null = null
  private listeningPort: number | null = null
  private readonly sessions = new Map<string, HttpSession>()
  private sweepTimer: ReturnType<typeof setInterval> | null = null
  private readonly now: () => number

  constructor(private readonly deps: McpHttpServerDeps) {
    this.now = deps.now ?? (() => Date.now())
  }

  get port(): number | null {
    return this.listeningPort
  }

  get sessionCount(): number {
    return this.sessions.size
  }

  /** Listens on 127.0.0.1:`port` (0 = any free port). Rejects with the `listen` error. */
  async listen(port: number): Promise<number> {
    if (this.server) await this.close()
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        console.error('[mcp] HTTP request failed', error instanceof Error ? error.message : error)
        sendJson(response, 500, rpcError(-32603, 'Internal error'))
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen({ port, host: MCP_HOST, exclusive: true }, () => {
        server.off('error', reject)
        resolve()
      })
    })
    this.server = server
    this.listeningPort = (server.address() as AddressInfo).port
    this.sweepTimer = setInterval(() => this.sweep(), 60_000)
    this.sweepTimer.unref()
    return this.listeningPort
  }

  /** Stops listening and ends every session. */
  async close(): Promise<void> {
    if (this.sweepTimer) clearInterval(this.sweepTimer)
    this.sweepTimer = null
    const server = this.server
    this.server = null
    this.listeningPort = null
    await Promise.all(
      [...this.sessions.values()].map((s) => s.transport.close().catch(() => undefined))
    )
    this.sessions.clear()
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
    }
  }

  private sweep(): void {
    const limit = this.deps.idleMs ?? DEFAULT_IDLE_MS
    for (const [id, session] of this.sessions) {
      if (this.now() - session.lastUsed > limit) {
        this.sessions.delete(id)
        void session.transport.close().catch(() => undefined)
      }
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    const port = this.listeningPort ?? 0
    if (!isAllowedHost(request.headers.host, port)) {
      return sendJson(response, 403, rpcError(-32000, 'Forbidden: invalid Host header'))
    }
    if (!isAllowedOrigin(request.headers.origin, port)) {
      return sendJson(response, 403, rpcError(-32000, 'Forbidden: invalid Origin header'))
    }
    const path = (request.url ?? '').split('?')[0]
    if (path !== MCP_PATH) return sendJson(response, 404, rpcError(-32000, 'Not found'))
    const token = bearerOf(request)
    if (token === null || !this.deps.checkToken(token)) {
      return sendJson(
        response,
        401,
        rpcError(-32001, 'Unauthorized: a valid bearer token is required'),
        { 'WWW-Authenticate': 'Bearer realm="mongrove"' }
      )
    }

    let body: unknown
    if (request.method === 'POST') {
      try {
        body = JSON.parse(await readBody(request, MCP_DESKTOP_MAX_BODY))
      } catch (error) {
        if (error instanceof BodyTooLarge) {
          return sendJson(response, 413, rpcError(-32600, 'Request too large'))
        }
        return sendJson(response, 400, rpcError(-32700, 'Parse error'))
      }
    }

    const header = request.headers['mcp-session-id']
    const sessionId = typeof header === 'string' ? header : undefined
    if (sessionId !== undefined) {
      const session = this.sessions.get(sessionId)
      if (!session) return sendJson(response, 404, rpcError(-32001, 'Session not found'))
      session.lastUsed = this.now()
      return session.transport.handleRequest(request, response, body)
    }
    if (request.method !== 'POST' || !isInitializeRequest(body)) {
      return sendJson(
        response,
        400,
        rpcError(-32000, 'Bad Request: no valid session id (send initialize first)')
      )
    }
    this.makeRoom()
    const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (id) => {
        this.sessions.set(id, { transport, lastUsed: this.now() })
      }
    })
    await this.deps.hub.connect(transport, 'http', () => {
      if (transport.sessionId) this.sessions.delete(transport.sessionId)
    })
    await transport.handleRequest(request, response, body)
  }

  /** Closes the least recently used session when the cap is reached. */
  private makeRoom(): void {
    const max = this.deps.maxSessions ?? DEFAULT_MAX_SESSIONS
    while (this.sessions.size >= max) {
      let oldest: [string, HttpSession] | undefined
      for (const entry of this.sessions) {
        if (!oldest || entry[1].lastUsed < oldest[1].lastUsed) oldest = entry
      }
      if (!oldest) return
      this.sessions.delete(oldest[0])
      void oldest[1].transport.close().catch(() => undefined)
    }
  }
}
