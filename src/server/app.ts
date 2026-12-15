import { IPC_EVENTS } from '@shared/ipc-contract'
import type { CurrentUser } from '@shared/types/auth'
import type { ConnectionServices } from '../main/services/connections'
import { ConnectionManager } from '../main/services/connections/connection-manager'
import { ConnectionStore } from '../main/services/connections/connection-store'
import { QueryService } from '../main/services/query/query-service'
import { SecretStore } from '../main/services/secrets/secret-store'
import { AccessStore } from './access/access-store'
import { SessionStore, type SessionStoreOptions } from './auth/session-store'
import type { ServerConfig } from './config'
import { SharedConnections } from './connections/shared-connections'
import type { ChannelPolicyTable } from './policy/channel-policy'
import { connectionsFor, registerServerIpc } from './ipc/register-server-ipc'
import { ServerRegistrar } from './ipc/server-registrar'
import { McpSwitch } from './mcp/mcp-switch'
import { aesGcmEncryptor } from './secrets/aes-gcm-encryptor'
import { UploadStore } from './uploads/upload-store'
import { UserDataRegistry } from './users/user-data'
import { SERVER_VERSION } from './version'
import { SocketHub } from './ws/socket-hub'

export interface ServerAppOptions {
  sessions?: SessionStoreOptions
  /** Delay before a shared client closes once unused (default 5 minutes). */
  idleCloseMs?: number
  sessionWriteDelayMs?: number
  /** Replaces `CHANNEL_POLICY` (tests only, e.g. to exercise a write policy). */
  policies?: ChannelPolicyTable
}

/** Every server-mode service, wired together (no HTTP yet: see `http/server.ts`). */
export interface ServerApp {
  config: ServerConfig
  sessions: SessionStore
  access: AccessStore
  connections: ConnectionServices
  shared: SharedConnections
  uploads: UploadStore
  users: UserDataRegistry
  registrar: ServerRegistrar
  hub: SocketHub
  /** The admin's MCP on/off switch. */
  mcpSwitch: McpSwitch
  /**
   * Builds the `CurrentUser` of a signed-in subject: admin status and groups come from the
   * access store, so record the sign-in (and its claim groups) first.
   */
  userFor(identity: { sub: string; name: string; email?: string }): CurrentUser
  /** Stops timers, writes pending data and closes every MongoDB client. */
  close(): Promise<void>
}

export async function createServerApp(
  config: ServerConfig,
  options: ServerAppOptions = {}
): Promise<ServerApp> {
  const encryptor = aesGcmEncryptor(config.secretKey)
  const uploads = new UploadStore(config.dataDir, encryptor)
  const store = new ConnectionStore(config.dataDir)
  const secrets = new SecretStore(config.dataDir, encryptor)
  const access = new AccessStore(config.dataDir, config.admins, config.adminGroups)
  const mcpSwitch = new McpSwitch(config.dataDir, config.mcp)
  await Promise.all([store.load(), secrets.load(), access.load(), mcpSwitch.load()])
  const manager = new ConnectionManager({
    store,
    secrets,
    // TLS/SSH files are uploads; local paths are never read.
    readFile: (ref) => uploads.read(ref)
  })
  const connections: ConnectionServices = { store, secrets, manager }
  const hub = new SocketHub()
  const sessions = new SessionStore(options.sessions)

  const users = new UserDataRegistry(config.dataDir, {
    ...(options.sessionWriteDelayMs === undefined
      ? {}
      : { sessionWriteDelayMs: options.sessionWriteDelayMs }),
    onLoad: (data) => {
      data.sessions.retainRecentTabs(store.list().map((c) => c.id))
      data.settings.onChange((settings) =>
        hub.sendToUser(data.sub, IPC_EVENTS.settings.changed, settings)
      )
    }
  })

  const shared = new SharedConnections(manager, {
    ...(options.idleCloseMs === undefined ? {} : { idleCloseMs: options.idleCloseMs }),
    hasAccess: (sub, connectionId) => access.accessFor(sub, connectionId) !== null,
    onUserStatus: (sub, status) => hub.sendToUser(sub, IPC_EVENTS.connections.status, status)
  })

  // Running operations, owned per session (cancel only reaches your own).
  const queries = new Map<string, { sub: string; service: Promise<QueryService> }>()
  const queriesFor = (sessionId: string, sub: string): Promise<QueryService> => {
    let entry = queries.get(sessionId)
    if (!entry) {
      const service = users.get(sub).then(
        (data) =>
          new QueryService(shared.providerFor(sub), {
            defaultMaxTimeMS: () => data.settings.get().query.defaultTimeoutMs
          })
      )
      entry = { sub, service }
      queries.set(sessionId, entry)
    }
    return entry.service
  }
  const cancelWhere = async (
    match: (sub: string) => boolean,
    connectionId?: string
  ): Promise<void> => {
    const services = [...queries.values()].filter((e) => match(e.sub)).map((e) => e.service)
    for (const service of await Promise.all(services)) await service.cancelAll(connectionId)
  }

  const registrar = new ServerRegistrar({
    ...(options.policies ? { policies: options.policies } : {}),
    accessOf: (user, connectionId) => access.accessFor(user.sub, connectionId)
  })
  registerServerIpc(registrar, {
    version: SERVER_VERSION,
    access,
    connections,
    shared,
    uploads,
    users,
    hub,
    queriesFor,
    cancelUserOperations: (sub, connectionId) => cancelWhere((s) => s === sub, connectionId),
    cancelConnectionOperations: (connectionId) => cancelWhere(() => true, connectionId)
  })

  /**
   * Re-evaluates one user's live sessions after their access changed: refreshes their admin
   * status and groups, sends the new connection list, then revokes the connections they
   * lost (disconnect, cancelled operations) and tells them with `access:changed`. The list
   * goes first, so the renderer already knows the connection is gone when it sees the
   * disconnect, and keeps its tabs open with the "no access" state.
   */
  const refreshUser = (sub: string): void => {
    const isAdmin = access.isAdmin(sub)
    const groups = access.groupsOf(sub)
    const users = new Set<CurrentUser>(sessions.sessionsOf(sub).map((s) => s.user))
    for (const socket of hub.all()) if (socket.user.sub === sub) users.add(socket.user)
    for (const user of users) {
      user.isAdmin = isAdmin
      user.groups = [...groups]
    }
    const [user] = users
    if (user) {
      hub.sendToUser(
        sub,
        IPC_EVENTS.connections.changed,
        connectionsFor(user, { access, connections })
      )
    }
    for (const connectionId of shared.connectionsOf(sub)) {
      if (access.accessFor(sub, connectionId) !== null) continue
      void cancelWhere((s) => s === sub, connectionId)
      shared.revoke(sub, connectionId)
    }
    hub.sendToUser(sub, IPC_EVENTS.access.changed, null)
  }

  const unsubscribers = [
    // Each socket gets the list filtered for its own user.
    store.onChange((configs) => {
      hub.sendEach(IPC_EVENTS.connections.changed, (socket) =>
        connectionsFor(socket.user, { access, connections })
      )
      const ids = configs.map((c) => c.id)
      void users.loaded().then((all) => all.forEach((data) => data.sessions.retainRecentTabs(ids)))
    }),
    // Live updates: every change of someone's effective access (assignments, groups,
    // memberships, user removal) re-evaluates their sessions.
    access.onChange((affected) => {
      for (const sub of affected) refreshUser(sub)
    }),
    // A session that ends (sign-out, expiry) loses its sockets and its running operations.
    sessions.onEnd((session, reason) => {
      hub.endSession(session.id, reason)
      const entry = queries.get(session.id)
      queries.delete(session.id)
      void entry?.service.then((service) => service.cancelAll())
    })
  ]
  sessions.startSweeping()

  return {
    config,
    sessions,
    access,
    connections,
    shared,
    uploads,
    users,
    registrar,
    hub,
    mcpSwitch,
    userFor(identity) {
      const user: CurrentUser = {
        sub: identity.sub,
        name: identity.name,
        isAdmin: access.isAdmin(identity.sub),
        groups: access.groupsOf(identity.sub)
      }
      if (identity.email !== undefined) user.email = identity.email
      return user
    },
    async close() {
      sessions.stopSweeping()
      unsubscribers.forEach((unsubscribe) => unsubscribe())
      hub.closeAll()
      await cancelWhere(() => true)
      await users.flush().catch((error: unknown) => {
        console.error('[server] cannot write the sessions', error)
      })
      await shared.closeAll()
    }
  }
}
