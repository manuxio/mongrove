/**
 * `MongroveApi` over the server-mode WebSocket (features/server-mode.md). It behaves like
 * the Electron preload: every call resolves with the handler's value or rejects with the
 * `IpcError` of the `IpcResult` envelope, and `on…` methods return an unsubscribe function.
 */
import {
  IPC,
  IPC_EVENTS,
  type EventChannel,
  type EventPayload,
  type InvokeChannel,
  type InvokeRequest,
  type InvokeResponse,
  type MongroveApi,
  type Unsubscribe
} from '@shared/ipc-contract'
import { SERVER_WS_PATH } from '@shared/server-protocol'
import { RpcSocket, type RpcSocketOptions, type WebSocketLike } from './rpc-socket'
import { randomId } from '@renderer/lib/random-id'

/** Query parameter that identifies the browser tab (its own tab session survives reloads). */
export const WINDOW_KEY_PARAM = 'window'
const WINDOW_KEY_STORAGE = 'mongrove.windowKey'

export interface WebApi {
  api: MongroveApi
  socket: RpcSocket
}

export interface CreateWebApiOptions extends Partial<RpcSocketOptions> {
  /** Opens a new browser tab (`windows.open`). */
  openWindow?: () => void
}

interface LocationLike {
  protocol: string
  host: string
}

/** Same-origin WebSocket URL: `wss:` on https pages, `ws:` otherwise. */
export function serverSocketUrl(location: LocationLike, windowKey?: string): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  const query = windowKey ? `?${WINDOW_KEY_PARAM}=${encodeURIComponent(windowKey)}` : ''
  return `${scheme}://${location.host}${SERVER_WS_PATH}${query}`
}

/** A random key per browser tab, kept in sessionStorage (reloads keep it, new tabs do not). */
export function browserTabKey(): string | undefined {
  try {
    let key = window.sessionStorage.getItem(WINDOW_KEY_STORAGE)
    if (!key) {
      key = randomId()
      window.sessionStorage.setItem(WINDOW_KEY_STORAGE, key)
    }
    return key
  } catch {
    return undefined
  }
}

/**
 * Creates the API and starts the socket. `options` replace the browser defaults (tests
 * pass a fake socket factory and URL).
 */
export function createWebApi(options: CreateWebApiOptions = {}): WebApi {
  const socket = new RpcSocket({
    url: options.url ?? serverSocketUrl(window.location, browserTabKey()),
    // The DOM WebSocket has the members of WebSocketLike; its handler types are only stricter.
    createSocket: options.createSocket ?? ((url) => new WebSocket(url) as unknown as WebSocketLike),
    ...(options.backoff ? { backoff: options.backoff } : {}),
    ...(options.random ? { random: options.random } : {}),
    ...(options.onStateChange ? { onStateChange: options.onStateChange } : {}),
    ...(options.onSessionEnded ? { onSessionEnded: options.onSessionEnded } : {}),
    ...(options.checkSessionGone ? { checkSessionGone: options.checkSessionGone } : {})
  })

  function invoke<C extends InvokeChannel>(
    channel: C,
    ...request: InvokeRequest<C> extends void ? [] : [InvokeRequest<C>]
  ): Promise<InvokeResponse<C>> {
    return socket.invoke(channel, request[0]) as Promise<InvokeResponse<C>>
  }

  function subscribe<E extends EventChannel>(
    channel: E,
    callback: (payload: EventPayload<E>) => void
  ): Unsubscribe {
    return socket.subscribe(channel, (payload) => callback(payload as EventPayload<E>))
  }

  const openWindow =
    options.openWindow ?? (() => void window.open(window.location.href, '_blank', 'noopener'))

  const api: MongroveApi = {
    app: {
      getInfo: () => invoke(IPC.app.getInfo),
      onOpenSettings: (callback) => subscribe(IPC_EVENTS.app.openSettings, () => callback())
    },
    settings: {
      get: () => invoke(IPC.settings.get),
      set: (patch) => invoke(IPC.settings.set, patch),
      onChanged: (callback) => subscribe(IPC_EVENTS.settings.changed, callback)
    },
    history: {
      list: () => invoke(IPC.history.list),
      add: (entry) => invoke(IPC.history.add, entry),
      update: (request) => invoke(IPC.history.update, request),
      remove: (ids) => invoke(IPC.history.remove, { ids }),
      clear: () => invoke(IPC.history.clear),
      import: (request) => invoke(IPC.history.import, request),
      onChanged: (callback) => subscribe(IPC_EVENTS.history.changed, callback)
    },
    library: {
      get: () => invoke(IPC.library.get),
      save: (request) => invoke(IPC.library.save, request),
      savePipeline: (request) => invoke(IPC.library.savePipeline, request),
      saveScript: (request) => invoke(IPC.library.saveScript, request),
      delete: (id) => invoke(IPC.library.delete, { id }),
      setDefault: (request) => invoke(IPC.library.setDefault, request),
      onChanged: (callback) => subscribe(IPC_EVENTS.library.changed, callback)
    },
    dialog: {
      // No native dialog in the browser: file fields upload instead (admin.uploadFile).
      openFile: () => Promise.resolve(null),
      // Exports are downloaded from the job result instead.
      saveFile: () => Promise.resolve(null),
      openDirectory: () => Promise.resolve(null)
    },
    connections: {
      list: () => invoke(IPC.connections.list),
      save: (request) => invoke(IPC.connections.save, request),
      delete: (connectionId) => invoke(IPC.connections.delete, { connectionId }),
      duplicate: (connectionId) => invoke(IPC.connections.duplicate, { connectionId }),
      test: (request) => invoke(IPC.connections.test, request),
      connect: (connectionId) => invoke(IPC.connections.connect, { connectionId }),
      disconnect: (connectionId) => invoke(IPC.connections.disconnect, { connectionId }),
      reconnect: (connectionId) => invoke(IPC.connections.reconnect, { connectionId }),
      statuses: () => invoke(IPC.connections.statuses),
      onChanged: (callback) => subscribe(IPC_EVENTS.connections.changed, callback),
      onStatus: (callback) => subscribe(IPC_EVENTS.connections.status, callback)
    },
    connectionTransfer: {
      // No native dialog in the browser: the page reads the file and calls `preview`.
      openImportFile: () => Promise.resolve(null),
      preview: (request) => invoke(IPC.connectionTransfer.preview, request),
      apply: (request) => invoke(IPC.connectionTransfer.apply, request),
      export: (request) => invoke(IPC.connectionTransfer.export, request)
    },
    sshHostKeys: {
      list: () => invoke(IPC.sshHostKeys.list),
      trust: (request) => invoke(IPC.sshHostKeys.trust, request),
      remove: (request) => invoke(IPC.sshHostKeys.remove, request)
    },
    explorer: {
      listDatabases: (connectionId) => invoke(IPC.explorer.listDatabases, { connectionId }),
      databaseContents: (ref) => invoke(IPC.explorer.databaseContents, ref),
      listIndexes: (ref) => invoke(IPC.explorer.listIndexes, ref),
      estimatedCount: (ref) => invoke(IPC.explorer.estimatedCount, ref)
    },
    schema: {
      sample: (request) => invoke(IPC.schema.sample, request),
      analyze: (request) => invoke(IPC.schema.analyze, request),
      analysisProgress: (operationId) => invoke(IPC.schema.analysisProgress, { operationId }),
      cancelAnalysis: (operationId) => invoke(IPC.schema.cancelAnalysis, { operationId })
    },
    stats: {
      database: (ref) => invoke(IPC.stats.database, ref),
      collection: (ref) => invoke(IPC.stats.collection, ref)
    },
    windows: {
      current: () => invoke(IPC.windows.current),
      // A browser tab cannot receive tabs from another one: "New window" opens a new tab.
      open: () => {
        openWindow()
        return Promise.resolve()
      },
      tabMoved: (request) => invoke(IPC.windows.tabMoved, request),
      // The browser draws its own title bar and has no application menu.
      setTitleBarColors: () => Promise.resolve(),
      onTabRemoved: (callback) => subscribe(IPC_EVENTS.tabs.removed, callback)
    },
    session: {
      load: () => invoke(IPC.session.load),
      save: (session) => invoke(IPC.session.save, session),
      recentTabs: (connectionId) => invoke(IPC.session.recentTabs, { connectionId }),
      addRecentTabs: (request) => invoke(IPC.session.addRecentTabs, request),
      clearRecentTabs: (connectionId) => invoke(IPC.session.clearRecentTabs, { connectionId })
    },
    admin: {
      listUsers: () => invoke(IPC.admin.listUsers),
      addUser: (request) => invoke(IPC.admin.addUser, request),
      removeUser: (sub) => invoke(IPC.admin.removeUser, { sub }),
      listAssignments: () => invoke(IPC.admin.listAssignments),
      setAssignment: (request) => invoke(IPC.admin.setAssignment, request),
      setShellGrant: (request) => invoke(IPC.admin.setShellGrant, request),
      listGroups: () => invoke(IPC.admin.listGroups),
      unreadableSecrets: () => invoke(IPC.admin.unreadableSecrets),
      saveGroup: (request) => invoke(IPC.admin.saveGroup, request),
      deleteGroup: (id) => invoke(IPC.admin.deleteGroup, { id }),
      setGroupMembers: (request) => invoke(IPC.admin.setGroupMembers, request),
      linkProviderName: (request) => invoke(IPC.admin.linkProviderName, request),
      uploadFile: (request) => invoke(IPC.admin.uploadFile, request),
      createLocalUser: (request) => invoke(IPC.admin.createLocalUser, request),
      resetLocalPassword: (sub) => invoke(IPC.admin.resetLocalPassword, { sub }),
      resetLocalTotp: (sub) => invoke(IPC.admin.resetLocalTotp, { sub }),
      setLocalUserDisabled: (request) => invoke(IPC.admin.setLocalUserDisabled, request),
      onAccessChanged: (callback) => subscribe(IPC_EVENTS.access.changed, () => callback())
    },
    query: {
      find: (request) => invoke(IPC.query.find, request),
      findNext: (request) => invoke(IPC.query.findNext, request),
      count: (request) => invoke(IPC.query.count, request),
      explain: (request) => invoke(IPC.query.explain, request),
      cancel: (operationId) => invoke(IPC.query.cancel, { operationId })
    },
    documents: {
      insert: (request) => invoke(IPC.documents.insert, request),
      replace: (request) => invoke(IPC.documents.replace, request),
      delete: (request) => invoke(IPC.documents.delete, request),
      paste: (request) => invoke(IPC.documents.paste, request)
    },
    aggregation: {
      aggregate: (request) => invoke(IPC.aggregation.aggregate, request),
      aggregateNext: (request) => invoke(IPC.aggregation.aggregateNext, request),
      preview: (request) => invoke(IPC.aggregation.preview, request),
      count: (request) => invoke(IPC.aggregation.count, request),
      explain: (request) => invoke(IPC.aggregation.explain, request),
      write: (request) => invoke(IPC.aggregation.write, request),
      cancel: (operationId) => invoke(IPC.aggregation.cancel, { operationId })
    },
    charts: {
      read: (request) => invoke(IPC.charts.read, request),
      cancel: (operationId) => invoke(IPC.charts.cancel, { operationId })
    },
    bulk: {
      preview: (request) => invoke(IPC.bulk.preview, request),
      update: (request) => invoke(IPC.bulk.update, request),
      delete: (request) => invoke(IPC.bulk.delete, request),
      cancel: (operationId) => invoke(IPC.bulk.cancel, { operationId }),
      count: (request) => invoke(IPC.bulk.count, request),
      progress: (operationId) => invoke(IPC.bulk.progress, { operationId }),
      backup: (request) => invoke(IPC.bulk.backup, request)
    },
    databaseAdmin: {
      createCollection: (request) => invoke(IPC.databaseAdmin.createCollection, request),
      dropDatabase: (request) => invoke(IPC.databaseAdmin.dropDatabase, request),
      dropCollection: (request) => invoke(IPC.databaseAdmin.dropCollection, request),
      renameCollection: (request) => invoke(IPC.databaseAdmin.renameCollection, request),
      collectionOptions: (ref) => invoke(IPC.databaseAdmin.collectionOptions, ref),
      setValidation: (request) => invoke(IPC.databaseAdmin.setValidation, request)
    },
    indexes: {
      list: (ref) => invoke(IPC.indexes.list, ref),
      create: (request) => invoke(IPC.indexes.create, request),
      drop: (request) => invoke(IPC.indexes.drop, request),
      setHidden: (request) => invoke(IPC.indexes.setHidden, request),
      cancelBuild: (request) => invoke(IPC.indexes.cancelBuild, request)
    },
    users: {
      list: (scope) => invoke(IPC.users.list, scope),
      get: (ref) => invoke(IPC.users.get, ref),
      create: (request) => invoke(IPC.users.create, request),
      update: (request) => invoke(IPC.users.update, request),
      grantRoles: (request) => invoke(IPC.users.grantRoles, request),
      revokeRoles: (request) => invoke(IPC.users.revokeRoles, request),
      drop: (request) => invoke(IPC.users.drop, request),
      listRoles: (request) => invoke(IPC.users.listRoles, request),
      getRole: (ref) => invoke(IPC.users.getRole, ref),
      createRole: (request) => invoke(IPC.users.createRole, request),
      updateRole: (request) => invoke(IPC.users.updateRole, request),
      dropRole: (request) => invoke(IPC.users.dropRole, request)
    },
    mcp: {
      status: () => invoke(IPC.mcp.status),
      listTokens: () => invoke(IPC.mcp.listTokens),
      createToken: (request) => invoke(IPC.mcp.createToken, request),
      revokeToken: (id) => invoke(IPC.mcp.revokeToken, { id }),
      listGrants: () => invoke(IPC.mcp.listGrants),
      revokeGrant: (id) => invoke(IPC.mcp.revokeGrant, { id }),
      answerConfirmation: (answer) => invoke(IPC.mcp.answerConfirmation, answer),
      setEnabled: (enabled) => invoke(IPC.mcp.setEnabled, { enabled }),
      setConnectionSettings: (request) => invoke(IPC.mcp.setConnectionSettings, request),
      connectionDatabases: (connectionId) => invoke(IPC.mcp.connectionDatabases, { connectionId }),
      listAllCredentials: () => invoke(IPC.mcp.listAllCredentials),
      adminRevoke: (request) => invoke(IPC.mcp.adminRevoke, request),
      listActivity: (query) => invoke(IPC.mcp.listActivity, query),
      onConfirmRequest: (callback) => subscribe(IPC_EVENTS.mcp.confirmRequest, callback),
      onConfirmClosed: (callback) => subscribe(IPC_EVENTS.mcp.confirmClosed, callback),
      onChanged: (callback) => subscribe(IPC_EVENTS.mcp.changed, () => callback()),
      // Desktop only: the server refuses these channels (policy `denied`).
      desktopStatus: () => invoke(IPC.mcp.desktopStatus),
      desktopUpdate: (update) => invoke(IPC.mcp.desktopUpdate, update),
      revealToken: () => invoke(IPC.mcp.revealToken),
      rotateToken: () => invoke(IPC.mcp.rotateToken),
      revokeClient: (name) => invoke(IPC.mcp.revokeClient, { name }),
      answerClientApproval: (answer) => invoke(IPC.mcp.answerClientApproval, answer),
      pendingPrompts: () => invoke(IPC.mcp.pendingPrompts),
      onDesktopChanged: (callback) => subscribe(IPC_EVENTS.mcp.desktopChanged, callback),
      onClientApprovalRequest: (callback) =>
        subscribe(IPC_EVENTS.mcp.clientApprovalRequest, callback),
      onClientApprovalClosed: (callback) => subscribe(IPC_EVENTS.mcp.clientApprovalClosed, callback)
    },
    shell: {
      start: (request) => invoke(IPC.shell.start, request),
      evaluate: (request) => invoke(IPC.shell.evaluate, request),
      complete: (request) => invoke(IPC.shell.complete, request),
      setLocked: (request) => invoke(IPC.shell.setLocked, request),
      interrupt: (sessionId) => invoke(IPC.shell.interrupt, { sessionId }),
      restart: (sessionId) => invoke(IPC.shell.restart, { sessionId }),
      close: (sessionId) => invoke(IPC.shell.close, { sessionId }),
      onOutput: (callback) => subscribe(IPC_EVENTS.shell.output, callback)
    },
    serverStatus: {
      overview: (connectionId) => invoke(IPC.serverStatus.overview, { connectionId }),
      raw: (connectionId) => invoke(IPC.serverStatus.raw, { connectionId }),
      currentOp: (request) => invoke(IPC.serverStatus.currentOp, request),
      killOp: (request) => invoke(IPC.serverStatus.killOp, request)
    },
    profiler: {
      status: (ref) => invoke(IPC.profiler.status, ref),
      setLevel: (request) => invoke(IPC.profiler.setLevel, request),
      slowQueries: (request) => invoke(IPC.profiler.slowQueries, request)
    },
    importExport: {
      exportData: (request) => invoke(IPC.importExport.export, request),
      importData: (request) => invoke(IPC.importExport.import, request),
      previewExport: (request) => invoke(IPC.importExport.previewExport, request),
      previewImport: (request) => invoke(IPC.importExport.previewImport, request)
    },
    jobs: {
      list: () => invoke(IPC.jobs.list),
      cancel: (jobId) => invoke(IPC.jobs.cancel, { jobId }),
      dismiss: (jobId) => invoke(IPC.jobs.dismiss, { jobId }),
      onChanged: (callback) => subscribe(IPC_EVENTS.jobs.changed, callback),
      onRemoved: (callback) => subscribe(IPC_EVENTS.jobs.removed, callback)
    },
    // GridFS: downloads and uploads go through the browser with links (`createLink`,
    // `createUploadLink`); the desktop-only transfer channels are denied by policy.
    gridfs: {
      list: (request) => invoke(IPC.gridfs.list, request),
      count: (request) => invoke(IPC.gridfs.count, request),
      stats: (ref) => invoke(IPC.gridfs.stats, ref),
      previewText: (request) => invoke(IPC.gridfs.previewText, request),
      createLink: (request) => invoke(IPC.gridfs.createLink, request),
      delete: (request) => invoke(IPC.gridfs.delete, request),
      rename: (request) => invoke(IPC.gridfs.rename, request),
      download: (request) => invoke(IPC.gridfs.download, request),
      upload: (request) => invoke(IPC.gridfs.upload, request),
      cancelTransfer: (transferId) => invoke(IPC.gridfs.cancelTransfer, { transferId }),
      createUploadLink: (request) => invoke(IPC.gridfs.createUploadLink, request),
      onTransfer: (callback) => subscribe(IPC_EVENTS.gridfs.transfer, callback)
    },
    // Desktop only: the server refuses these channels (policy `denied`); the UI hides them.
    updates: {
      status: () => invoke(IPC.updates.status),
      check: () => invoke(IPC.updates.check),
      skip: (version) => invoke(IPC.updates.skip, { version }),
      onChanged: (callback) => subscribe(IPC_EVENTS.updates.changed, callback)
    }
  }

  socket.start()
  return { api, socket }
}
