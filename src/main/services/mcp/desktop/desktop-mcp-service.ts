import type { MongoClient } from 'mongodb'
import type { ConnectionConfig, ConnectionStatus } from '@shared/types/connection'
import type { McpDesktopStatus, McpDesktopUpdate } from '@shared/types/mcp'
import { IpcRequestError } from '../../../ipc/errors'
import { CONNECTION_ERROR_CODES } from '../../connections/connection-errors'
import {
  McpTrustStore,
  type McpAuditSink,
  type McpClientSource,
  type McpHistoryPort
} from '../types'
import type { McpDesktopSettingsStore } from './desktop-settings'
import type { DesktopPrompts } from './desktop-prompts'
import { McpHttpServer, MCP_HOST, MCP_PATH } from './http-server'
import { McpPipeServer } from './pipe-server'
import { McpDesktopHub } from './session-hub'

/** What the service needs from the connection services. */
export interface DesktopConnections {
  list(): readonly ConnectionConfig[]
  require(id: string): ConnectionConfig
  connect(id: string): Promise<ConnectionStatus>
  getClient(id: string): MongoClient
}

export interface DesktopMcpServiceDeps {
  version: string
  settings: McpDesktopSettingsStore
  prompts: DesktopPrompts
  connections: DesktopConnections
  audit: McpAuditSink
  history?: McpHistoryPort
  /** Local socket of the stdio launcher; null to serve HTTP only (tests). */
  pipePath: string | null
  /** The secret the stdio launcher must send first (`loadBridgeSecret`). */
  pipeSecret: () => string
  /** The command MCP clients run for stdio. */
  stdioCommand: () => McpDesktopStatus['stdio']
  /** Called with the new status after every change. */
  onChange?: (status: McpDesktopStatus) => void
}

/**
 * The desktop MCP server (features/mcp-server.md): Streamable HTTP on 127.0.0.1 with the
 * bearer token, the local socket of the stdio launcher, client approval, pause and the limits of
 * Settings › MCP server, on top of the shared core. Starts and stops with the settings.
 */
export class DesktopMcpService {
  private readonly hub: McpDesktopHub
  private readonly http: McpHttpServer
  private readonly pipe: McpPipeServer
  private state: McpDesktopStatus['state'] = 'off'
  private error: McpDesktopStatus['error'] = null
  /** Serialises start / stop. */
  private applying: Promise<void> = Promise.resolve()

  constructor(private readonly deps: DesktopMcpServiceDeps) {
    const { connections } = deps
    const clients: McpClientSource = {
      async client(connectionId) {
        const status = await connections.connect(connectionId)
        if (status.state !== 'connected') {
          throw new IpcRequestError(
            status.error?.code ?? CONNECTION_ERROR_CODES.notConnected,
            status.error?.message ?? 'Cannot connect'
          )
        }
        return connections.getClient(connectionId)
      },
      config: (connectionId) => connections.require(connectionId)
    }
    this.hub = new McpDesktopHub({
      version: deps.version,
      settings: deps.settings,
      approve: (question) => deps.prompts.approve(question),
      confirm: deps.prompts,
      configs: () => connections.list(),
      clients,
      audit: deps.audit,
      trust: new McpTrustStore(),
      ...(deps.history ? { history: deps.history } : {}),
      onSessionsChange: () => this.emit()
    })
    this.http = new McpHttpServer({
      hub: this.hub,
      checkToken: (token) => deps.settings.checkToken(token)
    })
    this.pipe = new McpPipeServer(this.hub, deps.pipeSecret)
  }

  status(): McpDesktopStatus {
    const settings = this.deps.settings.get()
    const port = this.http.port ?? settings.port
    return {
      enabled: settings.enabled,
      paused: settings.paused,
      port: settings.port,
      state: this.state,
      error: this.error,
      endpointUrl: `http://${MCP_HOST}:${port}${MCP_PATH}`,
      tokenHint: this.deps.settings.tokenHint(),
      tokenPersistent: this.deps.settings.tokenPersistent,
      limits: settings.limits,
      clients: [...settings.clients].sort((a, b) =>
        (b.lastSeenAt ?? b.approvedAt).localeCompare(a.lastSeenAt ?? a.approvedAt)
      ),
      connected: this.hub.connectedClients(),
      stdio: this.deps.stdioCommand()
    }
  }

  /** Starts the listeners when MCP is on. */
  start(): Promise<void> {
    return this.apply()
  }

  async update(update: McpDesktopUpdate): Promise<McpDesktopStatus> {
    const before = this.deps.settings.get()
    const after = await this.deps.settings.update(update)
    // Pausing (or turning off) denies whatever waits for the user.
    if ((after.paused && !before.paused) || (!after.enabled && before.enabled)) {
      this.deps.prompts.cancelAll()
    }
    if (after.enabled !== before.enabled || after.port !== before.port) await this.apply()
    else this.emit()
    return this.status()
  }

  /** A new token: requests with the old one are refused from now on. */
  async rotateToken(): Promise<McpDesktopStatus> {
    await this.deps.settings.rotateToken()
    this.emit()
    return this.status()
  }

  token(): string {
    return this.deps.settings.token()
  }

  async revokeClient(name: string): Promise<McpDesktopStatus> {
    await this.deps.settings.revokeClient(name)
    this.deps.prompts.cancelClient(name)
    await this.hub.closeClient(name)
    this.emit()
    return this.status()
  }

  /** Stops listening, ends every session and denies pending prompts (quit). */
  async stop(): Promise<void> {
    this.deps.prompts.cancelAll()
    await this.applying.catch(() => undefined)
    await this.stopListeners()
  }

  private apply(): Promise<void> {
    this.applying = this.applying.catch(() => undefined).then(() => this.applyNow())
    return this.applying
  }

  private async applyNow(): Promise<void> {
    await this.stopListeners()
    const settings = this.deps.settings.get()
    if (!settings.enabled) {
      this.state = 'off'
      this.error = null
      this.emit()
      return
    }
    try {
      await this.http.listen(settings.port)
      if (this.deps.pipePath !== null) {
        try {
          await this.pipe.listen(this.deps.pipePath)
        } catch (error) {
          // HTTP still works; stdio clients cannot connect.
          console.error('[mcp] cannot open the stdio socket', (error as Error).message)
        }
      }
      this.state = 'running'
      this.error = null
    } catch (error) {
      this.state = 'error'
      this.error = (error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'portInUse' : 'failed'
      console.error('[mcp] cannot start the MCP server', (error as Error).message)
    }
    this.emit()
  }

  private async stopListeners(): Promise<void> {
    await this.hub.closeAll()
    await Promise.all([this.http.close(), this.pipe.close()])
  }

  private emit(): void {
    try {
      this.deps.onChange?.(this.status())
    } catch (error) {
      console.error('[mcp] status listener failed', error)
    }
  }
}
