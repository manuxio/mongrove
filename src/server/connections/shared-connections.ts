import type { MongoClient } from 'mongodb'
import type { ConnectionConfig, ConnectionStatus } from '@shared/types/connection'
import { IpcRequestError } from '../../main/ipc/errors'
import type { ClientProvider } from '../../main/services/connections/client-provider'
import { CONNECTION_ERROR_CODES } from '../../main/services/connections/connection-errors'
import type { ConnectionManager } from '../../main/services/connections/connection-manager'

/** The shared client of a connection closes this long after its last user leaves. */
export const SHARED_CLIENT_IDLE_MS = 5 * 60 * 1000

/** Delivers a status to one user (their sockets). */
export type UserStatusSink = (sub: string, status: ConnectionStatus) => void

export interface SharedConnectionsOptions {
  idleCloseMs?: number
  /** Whether the user may still see this connection (checked before every status event). */
  hasAccess: (sub: string, connectionId: string) => boolean
  onUserStatus: UserStatusSink
}

/**
 * Server-mode view of the `ConnectionManager` (features/server-mode.md, "Connections on the
 * server"): one shared `MongoClient` per connection, while "connected" is per user. Each
 * user opens and closes connections for themselves and only receives status events of the
 * connections they opened. The shared client closes `idleCloseMs` after its last user
 * leaves.
 */
export class SharedConnections {
  /** connection id → subs that opened it. */
  private readonly users = new Map<string, Set<string>>()
  private readonly closeTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly idleCloseMs: number
  private readonly unsubscribe: () => void

  constructor(
    private readonly manager: ConnectionManager,
    private readonly options: SharedConnectionsOptions
  ) {
    this.idleCloseMs = options.idleCloseMs ?? SHARED_CLIENT_IDLE_MS
    this.unsubscribe = manager.onStatus((status) => {
      for (const sub of this.users.get(status.connectionId) ?? []) {
        if (this.options.hasAccess(sub, status.connectionId)) {
          this.options.onUserStatus(sub, status)
        }
      }
    })
  }

  isConnected(sub: string, connectionId: string): boolean {
    return this.users.get(connectionId)?.has(sub) ?? false
  }

  /** Users that currently have a connection open (for tests and diagnostics). */
  usersOf(connectionId: string): string[] {
    return [...(this.users.get(connectionId) ?? [])]
  }

  /** Opens the connection for `sub` (sharing the client if it is already open). */
  connect(sub: string, connectionId: string): Promise<ConnectionStatus> {
    this.manager.getConfig(connectionId)
    this.cancelClose(connectionId)
    let set = this.users.get(connectionId)
    if (!set) {
      set = new Set()
      this.users.set(connectionId, set)
    }
    set.add(sub)
    return this.manager.connect(connectionId)
  }

  /**
   * "Reconnect now" (features/error-states.md): checks the shared client again (which every
   * user of the connection benefits from), or opens it for `sub` when they had not.
   */
  reconnect(sub: string, connectionId: string): Promise<ConnectionStatus> {
    if (!this.isConnected(sub, connectionId)) return this.connect(sub, connectionId)
    return this.manager.reconnect(connectionId)
  }

  /** Closes the connection for `sub` only; the shared client may stay open for others. */
  disconnect(sub: string, connectionId: string): Promise<void> {
    if (this.leave(sub, connectionId)) {
      this.options.onUserStatus(sub, { connectionId, state: 'disconnected' })
    }
    return Promise.resolve()
  }

  /**
   * `sub` lost access: they leave the connection and their sockets are told it is
   * disconnected with `reason: 'accessRevoked'`. Running operations are cancelled by the
   * caller.
   */
  revoke(sub: string, connectionId: string): void {
    if (this.leave(sub, connectionId)) {
      this.options.onUserStatus(sub, {
        connectionId,
        state: 'disconnected',
        reason: 'accessRevoked'
      })
    }
  }

  /** The connection was deleted: every user is told it is disconnected. */
  forget(connectionId: string): void {
    const subs = this.users.get(connectionId) ?? new Set<string>()
    this.users.delete(connectionId)
    this.cancelClose(connectionId)
    for (const sub of subs) this.options.onUserStatus(sub, { connectionId, state: 'disconnected' })
  }

  /** Statuses of the connections `sub` has open. */
  statuses(sub: string): ConnectionStatus[] {
    const result: ConnectionStatus[] = []
    for (const [connectionId, subs] of this.users) {
      if (!subs.has(sub) || !this.options.hasAccess(sub, connectionId)) continue
      const status = this.manager.status(connectionId)
      if (status.state !== 'disconnected') result.push(status)
    }
    return result
  }

  /** Connection ids `sub` has open. */
  connectionsOf(sub: string): string[] {
    return [...this.users].filter(([, subs]) => subs.has(sub)).map(([id]) => id)
  }

  /**
   * A `ClientProvider` for one user: the shared client, but only for connections the user
   * has opened (otherwise `errors:connection.notConnected`, as in the desktop app).
   */
  providerFor(sub: string): ClientProvider {
    return {
      getClient: (connectionId: string): MongoClient => {
        if (!this.isConnected(sub, connectionId)) {
          throw new IpcRequestError(CONNECTION_ERROR_CODES.notConnected, 'Connection is not open')
        }
        return this.manager.getClient(connectionId)
      },
      getConfig: (connectionId: string): ConnectionConfig => this.manager.getConfig(connectionId)
    }
  }

  /**
   * The shared client for a service that acts without opening the connection in the UI
   * (MCP tools): connects if needed. When no user has the connection open, the client
   * closes `idleCloseMs` after the last such use.
   */
  async serviceClient(connectionId: string): Promise<MongoClient> {
    this.cancelClose(connectionId)
    try {
      const status = await this.manager.connect(connectionId)
      if (status.state !== 'connected') {
        throw new IpcRequestError(
          status.error?.code ?? CONNECTION_ERROR_CODES.notConnected,
          status.error?.message ?? 'Cannot connect'
        )
      }
      return this.manager.getClient(connectionId)
    } finally {
      if (!this.users.has(connectionId)) this.scheduleClose(connectionId)
    }
  }

  /** Stops timers and closes every client (shutdown). */
  async closeAll(): Promise<void> {
    this.unsubscribe()
    for (const timer of this.closeTimers.values()) clearTimeout(timer)
    this.closeTimers.clear()
    this.users.clear()
    await this.manager.closeAll()
  }

  /** Removes `sub`; schedules the shared client's close when nobody is left. */
  private leave(sub: string, connectionId: string): boolean {
    const set = this.users.get(connectionId)
    if (!set?.delete(sub)) return false
    if (set.size === 0) {
      this.users.delete(connectionId)
      this.scheduleClose(connectionId)
    }
    return true
  }

  private scheduleClose(connectionId: string): void {
    this.cancelClose(connectionId)
    const timer = setTimeout(() => {
      this.closeTimers.delete(connectionId)
      if (this.users.has(connectionId)) return
      this.manager.disconnect(connectionId).catch((error: unknown) => {
        console.warn('[connections] cannot close an idle client:', (error as Error).message)
      })
    }, this.idleCloseMs)
    timer.unref()
    this.closeTimers.set(connectionId, timer)
  }

  private cancelClose(connectionId: string): void {
    const timer = this.closeTimers.get(connectionId)
    if (timer !== undefined) clearTimeout(timer)
    this.closeTimers.delete(connectionId)
  }
}
