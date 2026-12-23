import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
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
import { IPC_ERROR_CODES, isIpcError, type IpcError, type IpcResult } from '@shared/types/ipc'

// Only type imports and plain constants from @shared: this file is bundled as a sandboxed
// CommonJS preload and must not pull in main-process code.

/**
 * Invokes a channel and unwraps the `IpcResult` envelope. On failure it rejects with a plain
 * `IpcError` object (not an `Error` instance), because `contextBridge` drops custom
 * properties of `Error`s and the renderer needs the `code`.
 */
async function invoke<C extends InvokeChannel>(
  channel: C,
  ...request: InvokeRequest<C> extends void ? [] : [InvokeRequest<C>]
): Promise<InvokeResponse<C>> {
  const result = (await ipcRenderer.invoke(channel, ...request)) as IpcResult<InvokeResponse<C>>
  if (result.ok) return result.value
  const error: IpcError = isIpcError(result.error)
    ? result.error
    : { name: 'MongroveIpcError', code: IPC_ERROR_CODES.internal, message: 'Internal error' }
  // Rejecting with a plain object on purpose (see above).
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
  return Promise.reject(error)
}

function subscribe<E extends EventChannel>(
  channel: E,
  callback: (payload: EventPayload<E>) => void
): Unsubscribe {
  // The IpcRendererEvent is not forwarded: it exposes `sender` (ipcRenderer) to the page.
  const listener = (_event: IpcRendererEvent, payload: EventPayload<E>): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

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
    openFile: (request) => invoke(IPC.dialog.openFile, request),
    saveFile: (request) => invoke(IPC.dialog.saveFile, request),
    openDirectory: () => invoke(IPC.dialog.openDirectory)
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
    openImportFile: (request) => invoke(IPC.connectionTransfer.openImportFile, request),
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
    open: (request) => invoke(IPC.windows.open, request),
    tabMoved: (request) => invoke(IPC.windows.tabMoved, request),
    setTitleBarColors: (request) => invoke(IPC.windows.setTitleBarColors, request),
    onTabRemoved: (callback) => subscribe(IPC_EVENTS.tabs.removed, callback)
  },
  session: {
    load: () => invoke(IPC.session.load),
    save: (session) => invoke(IPC.session.save, session),
    recentTabs: (connectionId) => invoke(IPC.session.recentTabs, { connectionId }),
    addRecentTabs: (request) => invoke(IPC.session.addRecentTabs, request),
    clearRecentTabs: (connectionId) => invoke(IPC.session.clearRecentTabs, { connectionId })
  },
  // Server mode only: the desktop app registers no admin handlers, so these calls reject.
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
  // Tokens, grants, the switch and the activity log are server mode only (they reject here).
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
    // Server mode only: the desktop app registers no handler, so this rejects.
    createUploadLink: (request) => invoke(IPC.gridfs.createUploadLink, request),
    onTransfer: (callback) => subscribe(IPC_EVENTS.gridfs.transfer, callback)
  },
  updates: {
    status: () => invoke(IPC.updates.status),
    check: () => invoke(IPC.updates.check),
    skip: (version) => invoke(IPC.updates.skip, { version }),
    onChanged: (callback) => subscribe(IPC_EVENTS.updates.changed, callback)
  }
}

contextBridge.exposeInMainWorld('api', api)
