import { hkdfSync } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IPC_EVENTS } from '@shared/ipc-contract'
import type { CurrentUser } from '@shared/types/auth'
import type { ConnectionStatus } from '@shared/types/connection'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { shellSocketKey, socketIdOf } from '../main/ipc/shell'
import type { ConnectionServices } from '../main/services/connections'
import { ConnectionManager } from '../main/services/connections/connection-manager'
import { CONNECTIONS_FILE, ConnectionStore } from '../main/services/connections/connection-store'
import { KNOWN_HOSTS_FILE, KnownHostsStore } from '../main/services/connections/known-hosts-store'
import { QueryService } from '../main/services/query/query-service'
import { SECRETS_FILE, SecretStore } from '../main/services/secrets/secret-store'
import { forkLauncher } from '../main/services/shell/fork-launcher'
import { mongoshRuntimeVersion } from '../main/services/shell/runtime-version'
import { ShellService } from '../main/services/shell/shell-service'
import type { WorkerLauncher } from '../main/services/shell/worker-protocol'
import { ACCESS_FILE, AccessStore } from './access/access-store'
import { SessionStore, type SessionStoreOptions } from './auth/session-store'
import {
  LOCAL_USERS_FILE,
  LocalUserStore,
  type LocalUserStoreOptions
} from './auth/local/local-user-store'
import { registerLocalAuthIpc } from './auth/local/register-local-ipc'
import type { ServerConfig } from './config'
import { SharedConnections } from './connections/shared-connections'
import type { ChannelPolicyTable } from './policy/channel-policy'
import { connectionsFor, registerServerIpc, type ServerIpcHandle } from './ipc/register-server-ipc'
import { ServerRegistrar } from './ipc/server-registrar'
import {
  CREDENTIALS_FILE,
  McpCredentialStore,
  type McpCredentialStoreOptions
} from './mcp/auth/credential-store'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpTrustStore } from '../main/services/mcp/types'
import { McpAuditLog } from './mcp/audit-log'
import { McpConfirmBroker } from './mcp/confirm-broker'
import { McpConfirmRelay, type McpConfirmRelayOptions } from './mcp/confirm-relay'
import { createMcpEndpoint } from './mcp/mcp-endpoint'
import { MCP_SWITCH_FILE, McpSwitch } from './mcp/mcp-switch'
import { registerMcpIpc } from './mcp/register-mcp-ipc'
import { aesGcmEncryptor } from './secrets/aes-gcm-encryptor'
import { UploadStore } from './uploads/upload-store'
import { registerImportExportIpc } from '../main/ipc/import-export'
import { requireUser } from './ipc/server-registrar'
import { ImportExportService } from '../main/services/import-export/import-export-service'
import { JobManager } from '../main/services/import-export/job-manager'
import { DEFAULT_MAX_IMPORT_BYTES, DEFAULT_MAX_TIME_MS } from './config'
import { ServerFilePorts } from './transfers/server-file-ports'
import { TransferStore } from './transfers/transfer-store'
import { USERS_DIR, UserDataRegistry } from './users/user-data'
import { openServerState, type ServerState } from './state/server-state'
import { shellWorkerExecArgv } from './shell/worker-flags'
import { SERVER_VERSION } from './version'
import { SocketHub } from './ws/socket-hub'
import { GridFsLinks } from '../main/services/gridfs/gridfs-links'
import { registerServerGridFsIpc } from './gridfs/register-gridfs-ipc'
import { DEFAULT_GRIDFS_MAX_UPLOAD_MB } from './gridfs/limits'

export interface ServerAppOptions {
  sessions?: SessionStoreOptions
  /** Delay before a shared client closes once unused (default 5 minutes). */
  idleCloseMs?: number
  sessionWriteDelayMs?: number
  /** Replaces `CHANNEL_POLICY` (tests only, e.g. to exercise a write policy). */
  policies?: ChannelPolicyTable
  /** Options of the MCP credential store (tests: clock). */
  credentials?: McpCredentialStoreOptions
  /** How long a write confirmation waits for the user (default 60 s). */
  mcpConfirmTimeoutMs?: number
  /** Timings of the cross-replica confirmation relay (tests). */
  mcpRelay?: McpConfirmRelayOptions
  /** Starts SmartShell workers (tests); default: `shell-worker.js` next to the server build. */
  shellLauncher?: WorkerLauncher
  /** Largest GridFS upload in bytes (`MONGROVE_GRIDFS_MAX_UPLOAD_MB`, default 1024 MiB). */
  gridFsMaxUploadBytes?: number
  /** Options of the local account store (tests: clock, lower scrypt cost). */
  localUsers?: LocalUserStoreOptions
  /** Where start-up warnings go (default `console.warn`). */
  log?: (message: string) => void
  /**
   * The state store (tests); default: from `config.state` (shared MongoDB database) or the
   * data folder. Closed by `close()`.
   */
  state?: ServerState
}

/** Every server-mode service, wired together (no HTTP yet: see `http/server.ts`). */
export interface ServerApp {
  config: ServerConfig
  /** Where the state is kept: the data folder, or the shared state database. */
  state: ServerState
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
  /** MCP personal access tokens and OAuth clients, grants and tokens. */
  credentials: McpCredentialStore
  /** MCP activity log (Administration › MCP › Activity). */
  mcpAudit: McpAuditLog
  /** Write confirmations sent to the users' browser tabs. */
  mcpConfirmations: McpConfirmBroker
  /** SmartShell sessions, owned per socket. */
  shell: ShellService
  /** Import / export jobs, owned per user. */
  jobs: JobManager
  /** Uploaded import files and export downloads. */
  transfers: TransferStore
  /** GridFS media, download and upload links (`/api/gridfs/<token>`, features/gridfs.md). */
  gridFsLinks: GridFsLinks
  /** Largest GridFS upload, in bytes. */
  gridFsMaxUploadBytes: number
  /** Local accounts (`MONGROVE_AUTH=local`); null with the other sign-in modes. */
  localUsers: LocalUserStore | null
  /** The `/mcp` endpoint (Streamable HTTP). */
  handleMcp(request: IncomingMessage, response: ServerResponse): Promise<void>
  /**
   * A browser tab's socket closed: its pending confirmation moves to another tab and its
   * shells end.
   */
  onSocketClosed(socketId: number): void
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
  const log = options.log ?? ((message: string) => console.warn(message))
  // features/server-replicas.md: the data folder, or the database shared by every replica.
  const state = options.state ?? (await openServerState(config, encryptor, log))
  const documents = state.documents
  const uploads = new UploadStore(config.dataDir, encryptor, state.uploads)
  const store = new ConnectionStore(documents)
  const secrets = new SecretStore(documents, encryptor)
  // Trusted SSH host keys (features/ssh-host-keys.md), shared by every user and replica.
  const knownHosts = new KnownHostsStore(documents)
  const access = new AccessStore(config.dataDir, config.admins, config.adminGroups, documents)
  const mcpSwitch = new McpSwitch(config.dataDir, config.mcp, documents)
  const credentials = new McpCredentialStore(config.dataDir, {
    isUserActive: (sub) => isUserActive(sub),
    ...options.credentials,
    documents
  })
  // The activity log stays in each replica's data folder.
  const mcpAudit = new McpAuditLog(config.dataDir)
  const localUsers =
    config.auth === 'local'
      ? new LocalUserStore(config.dataDir, encryptor, {
          recoveryCodeKey: Buffer.from(
            hkdfSync('sha256', config.secretKey, '', 'mongrove recovery codes', 32)
          ),
          ...options.localUsers,
          ...(state.shared
            ? { documents, ...(state.lockouts ? { lockouts: state.lockouts } : {}) }
            : {})
        })
      : null
  await Promise.all([
    localUsers?.load(),
    store.load(),
    secrets.load(),
    knownHosts.load(),
    access.load(),
    mcpSwitch.load(),
    credentials.load(),
    mcpAudit.load()
  ])
  const unreadable = secrets.unreadable().length
  if (unreadable > 0) {
    log(
      `[secrets] WARNING: the stored passwords of ${unreadable} connection(s) cannot be ` +
        'decrypted: MONGROVE_SECRET_KEY is not the key they were saved with. Restore that key, ' +
        'or enter the passwords again (Administration, Connections).'
    )
  }
  // MONGROVE_LOCAL_ADMIN_RESET (features/local-auth.md): the first administrator sets up
  // their account again; nothing else changes.
  if (localUsers && config.local?.reset) {
    await localUsers.resetAdministrator(config.local.admin)
    log(
      `[auth] WARNING: MONGROVE_LOCAL_ADMIN_RESET=true: the first administrator ` +
        `"${config.local.admin}" was reset and must set up their account again. Set it back ` +
        'to false once they have signed in: every start resets them again.'
    )
  }
  const manager = new ConnectionManager({
    store,
    secrets,
    knownHosts,
    // TLS/SSH files are uploads; local paths are never read.
    readFile: (ref) => uploads.read(ref)
  })
  const connections: ConnectionServices = { store, secrets, manager, knownHosts }
  const hub = new SocketHub()
  /**
   * Whether a user may use anything (MCP credentials, connections): a local account that
   * exists, has a password and is not disabled; with the other sign-in modes, a known user.
   */
  function isUserActive(sub: string): boolean {
    if (localUsers) {
      const account = localUsers.get(sub)
      return account !== undefined && !account.disabled && account.passwordHash !== null
    }
    return access.hasUser(sub)
  }
  if (localUsers) access.setUserCheck(isUserActive)

  const sessions = new SessionStore({
    cookieSecure: config.cookieSecure,
    ...options.sessions,
    ...(state.sessions ? { backend: state.sessions } : {}),
    // A session signed in on another replica: its user's rights as this replica knows them.
    onLoad: (session) => {
      session.user.isAdmin = access.isAdmin(session.user.sub)
      session.user.groups = access.groupsOf(session.user.sub)
      session.user.canUseShell = access.canUseShell(session.user.sub)
    }
  })
  if (localUsers && config.local?.reset) {
    // The reset administrator's sessions (other replicas included) and MCP credentials end.
    await sessions.endSessionsOf(config.local.admin)
    await credentials.revokeAllFor(config.local.admin)
  }

  const users = new UserDataRegistry(config.dataDir, {
    ...(state.shared ? { documents } : {}),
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

  // SmartShell (features/smartshell.md): one forked worker per shell tab, owned by the
  // browser tab's socket. Workers cannot open other connections; a user without write
  // access gets the read-only guard. Settings are per user, but the service reads them
  // without an owner: the defaults apply on the server.
  const runtimeVersion = mongoshRuntimeVersion()
  const shell = new ShellService({
    launch:
      options.shellLauncher ??
      forkLauncher({
        // The worker is built next to the server bundle (out/server/shell-worker.js).
        script: join(dirname(fileURLToPath(import.meta.url)), 'shell-worker.js'),
        runtimeVersion,
        execArgv: shellWorkerExecArgv()
      }),
    clientSettings: (connectionId, appName) =>
      manager.separateClientSettings(connectionId, appName),
    batchSize: () => DEFAULT_SETTINGS.query.pageSize,
    lockedTimeLimitMs: () => DEFAULT_SETTINGS.shell.lockedTimeLimitMs,
    allowNewConnections: false,
    forcedReadOnly: (owner, connectionId) =>
      owner.sub === undefined || access.accessFor(owner.sub, connectionId) !== 'readwrite',
    emit: (ownerKey, event) => {
      const socketId = socketIdOf(ownerKey)
      if (socketId !== undefined) hub.sendTo(socketId, IPC_EVENTS.shell.output, event)
    },
    runtimeVersion,
    log
  })
  const isClosed = (status: ConnectionStatus): boolean =>
    status.state === 'disconnected' || status.state === 'error'

  const shared = new SharedConnections(manager, {
    ...(options.idleCloseMs === undefined ? {} : { idleCloseMs: options.idleCloseMs }),
    hasAccess: (sub, connectionId) => access.accessFor(sub, connectionId) !== null,
    onUserStatus: (sub, status) => {
      // A user who closes the connection (or loses it) loses their shells on it.
      if (isClosed(status)) {
        shell.closeWhere((owner, id) => owner.sub === sub && id === status.connectionId)
      }
      hub.sendToUser(sub, IPC_EVENTS.connections.status, status)
    }
  })

  // Running operations, owned per session (cancel only reaches your own).
  const queries = new Map<string, { sub: string; service: Promise<QueryService> }>()
  const queriesFor = (sessionId: string, sub: string): Promise<QueryService> => {
    let entry = queries.get(sessionId)
    if (!entry) {
      const service = users.get(sub).then(
        (data) =>
          new QueryService(shared.providerFor(sub), {
            defaultMaxTimeMS: () => data.settings.get().query.defaultTimeoutMs,
            maxTimeMSCeiling: config.maxTimeMSCeiling ?? DEFAULT_MAX_TIME_MS
          })
      )
      entry = { sub, service }
      queries.set(sessionId, entry)
    }
    return entry.service
  }
  // Import / export (features/import-export.md): jobs per user, files in the transfers folder.
  const transfers = new TransferStore(config.dataDir, {
    maxUploadBytes: config.maxImportBytes ?? DEFAULT_MAX_IMPORT_BYTES
  })
  await transfers.init()
  transfers.startSweeping()
  const jobs = new JobManager({
    events: {
      changed: (sub, job) => hub.sendToUser(sub, IPC_EVENTS.jobs.changed, job),
      removed: (sub, jobId) => hub.sendToUser(sub, IPC_EVENTS.jobs.removed, { jobId })
    }
  })
  // The per-user services of the IPC handlers (aggregation, charts, schema analysis, bulk),
  // set once they are registered below.
  let ipc: ServerIpcHandle | undefined = undefined
  /**
   * Cancels the running operations of the matching users (on one connection, or all): query
   * tabs, aggregations, chart reads, schema analyses, bulk changes and import / export jobs.
   * Used when access is revoked, on disconnect, connection deletion and shutdown.
   */
  const cancelWhere = async (
    match: (sub: string) => boolean,
    connectionId?: string
  ): Promise<void> => {
    // Started first: these services abort synchronously, before a revoked client closes.
    const perUser = ipc?.cancelWhere(match, connectionId)
    const services = [...queries.values()].filter((e) => match(e.sub)).map((e) => e.service)
    for (const service of await Promise.all(services)) await service.cancelAll(connectionId)
    await perUser
    await jobs.cancelWhere(
      (sub, job) => match(sub) && (connectionId === undefined || job.connectionId === connectionId)
    )
  }

  /**
   * features/server-replicas.md: a browser tab that reconnects to another replica finds its
   * connections open again (opened lazily, when the tab asks for the statuses).
   */
  let stopForgetting = (): void => undefined
  function openConnectionsOf(): NonNullable<
    Parameters<typeof registerServerIpc>[1]['openConnections']
  > {
    const resumed = new Set<string>()
    stopForgetting = sessions.onEnd((session) => resumed.delete(session.id))
    return {
      remember: (sessionId, connectionId, open) =>
        sessions.rememberConnection(sessionId, connectionId, open),
      async resume(sessionId, sub) {
        if (resumed.has(sessionId)) return
        resumed.add(sessionId)
        for (const connectionId of await sessions.rememberedConnections(sessionId)) {
          if (shared.isConnected(sub, connectionId)) continue
          if (!store.get(connectionId) || access.accessFor(sub, connectionId) === null) continue
          shared.connect(sub, connectionId).catch((error: unknown) => {
            console.warn('[connections] cannot reopen a connection:', (error as Error).message)
          })
        }
      }
    }
  }

  const registrar = new ServerRegistrar({
    ...(options.policies ? { policies: options.policies } : {}),
    accessOf: (user, connectionId) => access.accessFor(user.sub, connectionId),
    shellOf: (user) => access.canUseShell(user.sub)
  })
  ipc = registerServerIpc(registrar, {
    version: SERVER_VERSION,
    maxTimeMSCeiling: config.maxTimeMSCeiling ?? DEFAULT_MAX_TIME_MS,
    access,
    connections,
    shared,
    uploads,
    transfers,
    users,
    hub,
    shell,
    queriesFor,
    cancelUserOperations: (sub, connectionId) => cancelWhere((s) => s === sub, connectionId),
    ...(sessions.shared ? { openConnections: openConnectionsOf() } : {}),
    cancelConnectionOperations: (connectionId) => cancelWhere(() => true, connectionId),
    // A removed user: credentials revoked and sessions ended (any sign-in mode).
    revokeUserCredentials: async (sub) => {
      await credentials.revokeAllFor(sub)
      await sessions.endSessionsOf(sub)
    },
    authMode: config.auth,
    ...(localUsers
      ? {
          localAccounts: {
            stateOf: (sub: string) => localUsers.stateOf(sub, sub === config.local?.admin),
            async remove(sub: string) {
              await localUsers.remove(sub)
              await sessions.endSessionsOf(sub)
            }
          }
        }
      : {})
  })
  registerLocalAuthIpc(registrar, {
    local: localUsers,
    configuredAdmin: config.local?.admin ?? null,
    access,
    sessions,
    revokeCredentials: (sub) => credentials.revokeAllFor(sub),
    log
  })
  // GridFS (features/gridfs.md): links bound to the session that created them.
  const gridFsLinks = new GridFsLinks()
  const gridFsMaxUploadBytes =
    options.gridFsMaxUploadBytes ?? DEFAULT_GRIDFS_MAX_UPLOAD_MB * 1024 * 1024
  registerServerGridFsIpc(registrar, {
    connections,
    shared,
    users,
    links: gridFsLinks,
    maxUploadBytes: gridFsMaxUploadBytes
  })

  const importExport = new ImportExportService({
    jobs,
    files: new ServerFilePorts(transfers),
    providerFor: (sub) => shared.providerFor(sub),
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  registerImportExportIpc(registrar, {
    service: () => importExport,
    jobs,
    ownerOf: (event) => requireUser(event).user.sub
  })

  // MCP (features/mcp-server.md, "Server mode").
  // With several replicas the user's tabs may be on another one (features/server-replicas.md).
  const mcpConfirmations = new McpConfirmBroker(hub, {
    ...(options.mcpConfirmTimeoutMs === undefined
      ? {}
      : { timeoutMs: options.mcpConfirmTimeoutMs }),
    ...(state.mongo ? { relay: new McpConfirmRelay(state.mongo, hub, options.mcpRelay ?? {}) } : {})
  })
  const mcpTrust = new McpTrustStore()
  registerMcpIpc(registrar, {
    config,
    mcpSwitch,
    credentials,
    broker: mcpConfirmations,
    audit: mcpAudit,
    connections,
    shared
  })
  const handleMcp = createMcpEndpoint({
    config,
    version: SERVER_VERSION,
    mcpSwitch,
    credentials,
    access,
    store,
    shared,
    broker: mcpConfirmations,
    audit: mcpAudit,
    trust: mcpTrust
  })
  /** Tells admins' tabs to reload the MCP lists, at most every 2 seconds for activity. */
  let activityTimer: ReturnType<typeof setTimeout> | undefined
  const notifyAdmins = (): void => {
    hub.sendEach(IPC_EVENTS.mcp.changed, (socket) => (socket.user.isAdmin ? null : undefined))
  }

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
    const canUseShell = access.canUseShell(sub)
    const users = new Set<CurrentUser>(sessions.sessionsOf(sub).map((s) => s.user))
    for (const socket of hub.all()) if (socket.user.sub === sub) users.add(socket.user)
    for (const user of users) {
      user.isAdmin = isAdmin
      user.groups = [...groups]
      user.canUseShell = canUseShell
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
    // SmartShell (features/smartshell.md, rule 6): shells end at once when their user loses
    // the SmartShell permission or the connection; the others get the new guard.
    shell.closeWhere(
      (owner, connectionId) =>
        owner.sub === sub && (!canUseShell || access.accessFor(sub, connectionId) === null)
    )
    shell.refreshGuards()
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
      // Trust for 10 minutes ends when the user's access changes.
      mcpTrust.forget((key) => [...affected].some((sub) => key.startsWith(`${sub}\u0000`)))
    }),
    credentials.onChange((subs) => {
      for (const sub of subs) hub.sendToUser(sub, IPC_EVENTS.mcp.changed, null)
      notifyAdmins()
    }),
    mcpSwitch.onChange(() => hub.sendEach(IPC_EVENTS.mcp.changed, () => null)),
    mcpAudit.onRecord(() => {
      activityTimer ??= setTimeout(() => {
        activityTimer = undefined
        notifyAdmins()
      }, 2000)
      activityTimer.unref()
    }),
    // The shared client closed (idle, error, deleted connection): its shells end.
    manager.onStatus((status) => {
      if (isClosed(status)) shell.closeConnection(status.connectionId)
    }),
    // A session that ends (sign-out, expiry) loses its sockets, shells and running operations.
    sessions.onEnd((session, reason) => {
      for (const socket of hub.all()) {
        if (socket.sessionId === session.id) shell.closeOwner(shellSocketKey(socket.id))
      }
      hub.endSession(session.id, reason)
      gridFsLinks.forget((target) => target.sessionId === session.id)
      const entry = queries.get(session.id)
      queries.delete(session.id)
      void entry?.service.then((service) => service.cancelAll())
      // The per-user services (aggregation, charts, schema analysis, bulk) are shared by the
      // user's sessions on this replica: they stop with the last one.
      const sub = session.user.sub
      if (sessions.sessionsOf(sub).length === 0) void ipc?.cancelWhere((s) => s === sub)
    })
  ]
  sessions.startSweeping(state.sweepMs)

  // features/server-replicas.md: documents changed by another replica are reloaded, and the
  // stores tell this replica's browser tabs as if the change had been made here.
  const reloaders = new Map<string, () => Promise<void>>([
    [ACCESS_FILE, () => access.reload()],
    [CONNECTIONS_FILE, () => store.reload()],
    [SECRETS_FILE, () => secrets.reload()],
    [KNOWN_HOSTS_FILE, () => knownHosts.reload()],
    [MCP_SWITCH_FILE, () => mcpSwitch.reload()],
    [CREDENTIALS_FILE, () => credentials.sync()],
    [LOCAL_USERS_FILE, () => localUsers?.refresh() ?? Promise.resolve()]
  ])
  const userDocument = new RegExp(`^${USERS_DIR}/([0-9a-f]{64})/([^/]+)$`)
  const reloading = new Map<string, Promise<void>>()
  const reloadRemote = async (id: string): Promise<void> => {
    const reload = reloaders.get(id)
    if (reload) {
      if (await documents.isStale(id)) await reload()
      return
    }
    const match = userDocument.exec(id)
    if (!match?.[1] || !match[2] || !users.isLoaded(match[1])) return
    if (await documents.scope(`${USERS_DIR}/${match[1]}`).isStale(match[2])) {
      await users.reloadDocument(match[1], match[2])
    }
  }
  unsubscribers.push(
    documents.onRemoteChange((id) => {
      // One reload at a time per document; a change during a reload triggers another.
      const previous = reloading.get(id) ?? Promise.resolve()
      const next = previous
        .then(() => reloadRemote(id))
        .catch((error: unknown) => {
          console.error(`[state] cannot reload ${id}`, error)
        })
      reloading.set(id, next)
      void next.then(() => {
        if (reloading.get(id) === next) reloading.delete(id)
      })
    })
  )

  return {
    config,
    state,
    sessions,
    access,
    connections,
    shared,
    uploads,
    users,
    registrar,
    hub,
    mcpSwitch,
    credentials,
    mcpAudit,
    mcpConfirmations,
    shell,
    jobs,
    transfers,
    gridFsLinks,
    gridFsMaxUploadBytes,
    localUsers,
    handleMcp,
    onSocketClosed: (socketId) => {
      mcpConfirmations.socketClosed(socketId)
      shell.closeOwner(shellSocketKey(socketId))
    },
    userFor(identity) {
      const user: CurrentUser = {
        sub: identity.sub,
        name: identity.name,
        isAdmin: access.isAdmin(identity.sub),
        groups: access.groupsOf(identity.sub),
        canUseShell: access.canUseShell(identity.sub)
      }
      if (identity.email !== undefined) user.email = identity.email
      return user
    },
    async close() {
      sessions.stopSweeping()
      unsubscribers.forEach((unsubscribe) => unsubscribe())
      stopForgetting()
      if (activityTimer !== undefined) clearTimeout(activityTimer)
      await mcpConfirmations.close().catch((error: unknown) => {
        console.error('[server] cannot close the MCP confirmations', error)
      })
      shell.closeAll()
      hub.closeAll()
      await cancelWhere(() => true)
      await jobs.closeAll()
      await transfers.close()
      await users.flush().catch((error: unknown) => {
        console.error('[server] cannot write the sessions', error)
      })
      await credentials.flush().catch((error: unknown) => {
        console.error('[server] cannot write the MCP credentials', error)
      })
      await mcpAudit.flush()
      await shared.closeAll()
      await Promise.all(reloading.values())
      await state.close()
    }
  }
}
