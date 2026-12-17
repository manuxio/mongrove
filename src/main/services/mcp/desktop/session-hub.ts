import { randomUUID } from 'node:crypto'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  isJSONRPCNotification,
  isJSONRPCRequest,
  type JSONRPCMessage,
  type JSONRPCRequest,
  type MessageExtraInfo
} from '@modelcontextprotocol/sdk/types.js'
import type { ConnectionConfig } from '@shared/types/connection'
import type { McpDesktopTransport } from '@shared/types/mcp'
import { createPrincipal } from '../access'
import { createMcpServer } from '../mcp-server'
import {
  DEFAULT_MCP_LIMITS,
  McpCallLimiter,
  type McpAuditSink,
  type McpCaller,
  type McpClientSource,
  type McpConfirmPort,
  type McpHistoryPort,
  type McpLimits,
  type McpRuntime,
  type McpTrustStore
} from '../types'
import type { McpDesktopSettings } from './desktop-settings'
import { cleanClientName } from './desktop-settings'
import type { ApprovalQuestion } from './desktop-prompts'

/** Messages sent to MCP clients: English and stable (features/mcp-server.md, "Translations"). */
export const DESKTOP_MESSAGES = {
  paused: 'paused: Mongrove MCP is paused by the user, every call is refused; try again later',
  pausedNewClient: 'Mongrove MCP is paused by the user: new clients cannot connect now',
  notAllowed: 'this MCP client was not allowed by the user in Mongrove',
  revoked: 'this MCP client was revoked by the user in Mongrove',
  notInitialized: 'the session is not initialized: send initialize first'
} as const

/** JSON-RPC error code for refusals by the user (application-defined range). */
export const REFUSED_CODE = -32001

/** Client name used when `initialize` has none. */
export const UNKNOWN_CLIENT = 'MCP client'

type Verdict =
  { kind: 'pass' } | { kind: 'drop' } | { kind: 'reply'; message: JSONRPCMessage; close: boolean }

/**
 * Wraps a transport so that every incoming message is checked first (client approval,
 * revocation, pause). Messages are checked in order; only `initialize` of a new client waits
 * (for the user's answer).
 */
export class GatedTransport implements Transport {
  onclose?: () => void
  onerror?: (error: Error) => void
  onmessage?: (message: JSONRPCMessage, extra?: MessageExtraInfo) => void
  private chain: Promise<void> = Promise.resolve()

  constructor(
    private readonly inner: Transport,
    private readonly gate: (message: JSONRPCMessage) => Promise<Verdict> | Verdict
  ) {
    inner.onmessage = (message, extra) => {
      this.chain = this.chain
        .then(() => this.handle(message, extra))
        .catch((error: unknown) => {
          this.onerror?.(error instanceof Error ? error : new Error(String(error)))
        })
    }
    inner.onclose = () => this.onclose?.()
    inner.onerror = (error) => this.onerror?.(error)
  }

  get sessionId(): string | undefined {
    return this.inner.sessionId
  }

  setProtocolVersion = (version: string): void => {
    this.inner.setProtocolVersion?.(version)
  }

  start(): Promise<void> {
    return this.inner.start()
  }

  send(...args: Parameters<Transport['send']>): Promise<void> {
    return this.inner.send(...args)
  }

  close(): Promise<void> {
    return this.inner.close()
  }

  private async handle(message: JSONRPCMessage, extra?: MessageExtraInfo): Promise<void> {
    const verdict = await this.gate(message)
    if (verdict.kind === 'pass') {
      this.onmessage?.(message, extra)
      return
    }
    if (verdict.kind === 'drop') return
    const relatedRequestId = isJSONRPCRequest(message) ? message.id : undefined
    await this.inner.send(
      verdict.message,
      relatedRequestId === undefined ? {} : { relatedRequestId }
    )
    if (verdict.close) setTimeout(() => void this.inner.close().catch(() => undefined), 0)
  }
}

function errorReply(request: JSONRPCRequest, message: string, close = false): Verdict {
  return {
    kind: 'reply',
    message: { jsonrpc: '2.0', id: request.id, error: { code: REFUSED_CODE, message } },
    close
  }
}

interface Session {
  /** Random, per session: "Trust for 10 minutes" never outlives the session that gave it. */
  readonly id: string
  readonly transport: McpDesktopTransport
  readonly caller: McpCaller
  /** Set once the user (or the list of allowed clients) allowed it. */
  client: string | null
  close: () => Promise<void>
}

/** What the hub needs from the settings store. */
export interface HubSettings {
  get(): McpDesktopSettings
  isAllowed(name: string): boolean
  allowClient(name: string, version: string | null): Promise<void>
  touchClient(name: string): void
}

export interface McpDesktopHubDeps {
  version: string
  settings: HubSettings
  /** Asks the user to allow a new client. */
  approve: (question: ApprovalQuestion) => Promise<boolean>
  confirm: McpConfirmPort
  configs: () => readonly ConnectionConfig[]
  clients: McpClientSource
  audit: McpAuditSink
  trust: McpTrustStore
  history?: McpHistoryPort
  /** The set of connected clients changed. */
  onSessionsChange?: () => void
}

/**
 * The desktop MCP sessions (features/mcp-server.md): one SDK server per connected client,
 * over Streamable HTTP or the stdio pipe, acting as the desktop user (only the connections'
 * MCP settings restrict access). A new client is asked for at its `initialize`; allowed
 * clients are remembered; revoked clients are cut off; while paused every tool call and
 * resource read is refused with a clear message.
 */
export class McpDesktopHub {
  private readonly sessions = new Set<Session>()
  /** One approval question per client name at a time. */
  private readonly approving = new Map<string, Promise<boolean>>()
  /** Concurrent tool calls: per session and in total. */
  private readonly calls = new McpCallLimiter()

  constructor(private readonly deps: McpDesktopHubDeps) {}

  /** The limits of Settings › MCP server (read on every call). */
  limits(): McpLimits {
    const { maxDocuments, maxResponseBytes, maxTimeMS } = this.deps.settings.get().limits
    return {
      ...DEFAULT_MCP_LIMITS,
      maxDocuments,
      maxResponseBytes,
      maxTimeMS,
      defaultLimit: Math.min(DEFAULT_MCP_LIMITS.defaultLimit, maxDocuments)
    }
  }

  /** Starts a session on `inner`; `onClose` runs when it ends. */
  async connect(
    inner: Transport,
    transport: McpDesktopTransport,
    onClose?: () => void
  ): Promise<void> {
    const id = randomUUID()
    // Client names are self-reported: a trust is tied to this session, not to the name, so
    // another process that claims the same name does not inherit it.
    const caller: McpCaller = {
      sub: null,
      client: UNKNOWN_CLIENT,
      tokenKind: 'desktop',
      trustKey: `desktop:${id}`,
      credentialId: null,
      clientId: null
    }
    const gated = new GatedTransport(inner, (message) => this.check(session, message))
    const session: Session = {
      id,
      transport,
      caller,
      client: null,
      close: () => gated.close()
    }
    const limits = (): McpLimits => this.limits()
    const runtime: McpRuntime = {
      principal: createPrincipal(
        caller,
        // Nothing is visible before the client is allowed, or once it is revoked.
        () =>
          session.client !== null && this.deps.settings.isAllowed(session.client)
            ? this.deps.configs()
            : [],
        () => 'readwrite'
      ),
      clients: this.deps.clients,
      confirm: this.deps.confirm,
      audit: this.deps.audit,
      trust: this.deps.trust,
      // Read on every call, so changes in Settings › MCP server apply at once.
      get limits() {
        return limits()
      },
      calls: this.calls,
      ...(this.deps.history ? { history: this.deps.history } : {})
    }
    const server = createMcpServer(runtime, this.deps.version)
    this.sessions.add(session)
    // The SDK's Protocol keeps this handler and calls it first when the transport closes.
    gated.onclose = (): void => {
      if (!this.sessions.delete(session)) return
      void server.close().catch(() => undefined)
      onClose?.()
      if (session.client !== null) this.deps.onSessionsChange?.()
    }
    await server.connect(gated)
  }

  /** Names of the clients connected now (allowed sessions), sorted. */
  connectedClients(): string[] {
    const names = new Set<string>()
    for (const session of this.sessions) if (session.client !== null) names.add(session.client)
    return [...names].sort()
  }

  get sessionCount(): number {
    return this.sessions.size
  }

  /** Ends every session of a client (revoked). */
  async closeClient(name: string): Promise<void> {
    await Promise.all(
      [...this.sessions]
        .filter((s) => s.client === name)
        .map((s) => s.close().catch(() => undefined))
    )
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions].map((s) => s.close().catch(() => undefined)))
  }

  private check(session: Session, message: JSONRPCMessage): Promise<Verdict> | Verdict {
    if (isJSONRPCRequest(message)) {
      if (message.method === 'initialize') return this.initialize(session, message)
      if (message.method === 'ping') return { kind: 'pass' }
      if (session.client === null) return errorReply(message, DESKTOP_MESSAGES.notInitialized)
      if (!this.deps.settings.isAllowed(session.client)) {
        return errorReply(message, DESKTOP_MESSAGES.revoked, true)
      }
      if (this.deps.settings.get().paused) {
        if (message.method === 'tools/call') {
          return {
            kind: 'reply',
            message: {
              jsonrpc: '2.0',
              id: message.id,
              result: { content: [{ type: 'text', text: DESKTOP_MESSAGES.paused }], isError: true }
            },
            close: false
          }
        }
        if (message.method === 'resources/read') {
          return errorReply(message, DESKTOP_MESSAGES.paused)
        }
      }
      this.deps.settings.touchClient(session.client)
      return { kind: 'pass' }
    }
    if (isJSONRPCNotification(message) && session.client === null) {
      // Before the client is allowed only its own `initialized` notice may follow.
      return message.method === 'notifications/initialized' ? { kind: 'pass' } : { kind: 'drop' }
    }
    return { kind: 'pass' }
  }

  private async initialize(session: Session, request: JSONRPCRequest): Promise<Verdict> {
    if (session.client !== null) return { kind: 'pass' }
    const info = (request.params as { clientInfo?: { name?: unknown; version?: unknown } })
      ?.clientInfo
    const name = cleanClientName(info?.name) ?? UNKNOWN_CLIENT
    const version = typeof info?.version === 'string' ? info.version.slice(0, 50) : null
    const { settings } = this.deps
    if (!settings.isAllowed(name)) {
      if (settings.get().paused) return errorReply(request, DESKTOP_MESSAGES.pausedNewClient, true)
      let pending = this.approving.get(name)
      if (!pending) {
        pending = this.deps
          .approve({ client: name, version, transport: session.transport })
          .finally(() => this.approving.delete(name))
        this.approving.set(name, pending)
      }
      if (!(await pending)) return errorReply(request, DESKTOP_MESSAGES.notAllowed, true)
    }
    await settings.allowClient(name, version)
    session.client = name
    session.caller.client = name
    session.caller.trustKey = `desktop:${session.id}:${name}`
    this.deps.onSessionsChange?.()
    return { kind: 'pass' }
  }
}
