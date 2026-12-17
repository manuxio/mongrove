import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, net, shell, webContents } from 'electron'
import { readUpdatePolicy, systemUpdatePolicyDeps } from '../services/updates/update-policy'
import { UpdateService } from '../services/updates/update-service'
import { IPC_EVENTS } from '@shared/ipc-contract'
import type { ShellOutputEvent } from '@shared/types/shell'
import type { AppInfo } from '@shared/types/settings'
import { createConnectionServices, type ConnectionServices } from '../services/connections'
import { createOidcBrowserProvider } from '../services/connections/oidc-browser'
import { DatabaseAdminService } from '../services/database-admin/database-admin-service'
import { DocumentService } from '../services/documents/document-service'
import { grantedPathBackupTarget } from '../services/bulk/backup-target'
import { BulkService } from '../services/bulk/bulk-service'
import { AggregationService } from '../services/aggregation/aggregation-service'
import { ChartDataService } from '../services/charts/chart-data-service'
import { ExplorerService } from '../services/explorer/explorer-service'
import { SchemaService } from '../services/schema/schema-service'
import { SchemaAnalysisService } from '../services/schema/schema-analysis-service'
import { StatsService } from '../services/stats/stats-service'
import { IndexService } from '../services/indexes/index-service'
import { UsersService } from '../services/users/users-service'
import { QueryService } from '../services/query/query-service'
import { ProfilerService } from '../services/server-status/profiler-service'
import { ServerStatusService } from '../services/server-status/server-status-service'
import { electronEncryptor } from '../services/secrets/electron-encryptor'
import { SessionService } from '../services/session/session-service'
import { HistoryService } from '../services/history/history-service'
import { LibraryService } from '../services/library/library-service'
import { SettingsService } from '../services/settings/settings-service'
import { mongoshRuntimeVersion } from '../services/shell/runtime-version'
import { ShellService } from '../services/shell/shell-service'
import { utilityLauncher } from '../services/shell/utility-launcher'
import { WindowManager } from '../windows/window-manager'
import { electronTransferFiles } from './connection-transfer-files'
import { electronFileDialogs } from './dialog'
import { DesktopFilePorts } from '../services/import-export/file-ports'
import { ImportExportService } from '../services/import-export/import-export-service'
import { JobManager } from '../services/import-export/job-manager'
import { PathGrants } from '../services/import-export/path-grants'
import type { ImportExportIpcDeps } from './import-export'
import { mainT } from '../i18n'
import { DesktopMcpService } from '../services/mcp/desktop/desktop-mcp-service'
import { DesktopPrompts } from '../services/mcp/desktop/desktop-prompts'
import { McpDesktopSettingsStore } from '../services/mcp/desktop/desktop-settings'
import { historyAuditSink, historyPort } from '../services/mcp/desktop/history-bridge'
import { loadBridgeSecret, mcpPipePath } from '../services/mcp/desktop/pipe-server'
import { mcpPromptTarget } from '../windows/mcp-prompt-target'
import type { McpIpcDependencies } from './mcp'
import { createInvokeListener, type Broadcaster, type IpcRegistrar } from './handler'
import { registerIpcWith } from './register'
import type { ServerStatusIpcServices } from './server-status'
import type { SenderTrust } from './sender'
import { shellWindowKey, webContentsIdOf, type ShellIpcDependencies } from './shell'
import { GridFsLinks } from '../services/gridfs/gridfs-links'
import { GridFsService } from '../services/gridfs/gridfs-service'
import { TransferRegistry } from '../services/gridfs/transfers'
import {
  electronGridFsDialogs,
  installMediaProtocol,
  mediaUrl,
  sendTransferProgress
} from '../gridfs/media-protocol'
import type { GridFsDesktopDeps } from './gridfs'

export type { SenderTrust } from './sender'

/** Desktop: every job belongs to the app (all windows see them). */
export const DESKTOP_JOB_OWNER = 'local'

/** `IpcRegistrar` backed by Electron's `ipcMain`, with sender validation. */
export function createElectronRegistrar(trust: SenderTrust): IpcRegistrar {
  return {
    handle(channel, handler, validate) {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, createInvokeListener(channel, handler, validate, trust))
    }
  }
}

/** Sends an event to every open window. */
export const broadcastToAllWindows: Broadcaster = (channel, payload) => {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, payload)
    }
  }
}

export function getAppInfo(): AppInfo {
  return {
    mode: 'desktop',
    user: null,
    version: app.getVersion(),
    platform: process.platform,
    systemLocale: app.getSystemLocale(),
    runtime: {
      osVersion: getSystemVersion(),
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    }
  }
}

/** The OS release as Electron reports it ("10.0.26100", "15.1.0", "6.8.0-45-generic"). */
function getSystemVersion(): string {
  return process.getSystemVersion()
}

/** First automatic update check this long after start, so it never slows the startup. */
const UPDATE_START_DELAY_MS = 10_000

/**
 * The update check of the desktop app (features/update-check.md): `net.fetch` (Chromium's
 * network stack, so the system proxy is used), events to every window. Automatic checks run
 * only in packaged builds; the Settings button works everywhere.
 */
function createDesktopUpdates(settingsService: SettingsService): {
  service: UpdateService
  dispose: () => void
} {
  const service = new UpdateService({
    currentVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    linuxPackage: process.env['APPIMAGE'] ? 'appimage' : 'deb',
    fetch: (url, init) => net.fetch(url, init),
    settings: {
      get: () => settingsService.get().updates,
      set: (patch) => settingsService.set({ updates: patch })
    },
    // Read once: environment variable, Windows policy registry value, policy.json.
    disabledByPolicy: readUpdatePolicy(systemUpdatePolicyDeps()).then((policy) => policy.disabled),
    onChange: (status) => broadcastToAllWindows(IPC_EVENTS.updates.changed, status)
  })
  let previous = settingsService.get().updates
  const stopFollowing = settingsService.onChange((settings) => {
    const next = settings.updates
    const turnedOn = next.checkAutomatically && !previous.checkAutomatically
    const skipChanged = next.skippedVersion !== previous.skippedVersion
    previous = next
    if (turnedOn && app.isPackaged) void service.checkIfDue()
    else if (skipChanged) broadcastToAllWindows(IPC_EVENTS.updates.changed, service.status())
  })
  let stopTimer = (): void => undefined
  const startTimer = app.isPackaged
    ? setTimeout(() => {
        stopTimer = service.start()
      }, UPDATE_START_DELAY_MS)
    : null
  return {
    service,
    dispose: () => {
      if (startTimer) clearTimeout(startTimer)
      stopTimer()
      stopFollowing()
    }
  }
}

export interface RegisterIpcOptions {
  settingsService: SettingsService
  connections: ConnectionServices
  explorerService: ExplorerService
  schemaService: SchemaService
  schemaAnalysisService: SchemaAnalysisService
  statsService: StatsService
  queryService: QueryService
  documentService: DocumentService
  bulkService: BulkService
  aggregationService: AggregationService
  chartDataService: ChartDataService
  databaseAdminService: DatabaseAdminService
  indexService: IndexService
  serverStatus: ServerStatusIpcServices
  usersService: UsersService
  windowManager: WindowManager
  sessionService: SessionService
  historyLibrary?: { history: HistoryService; library: LibraryService }
  shell?: ShellIpcDependencies
  importExport?: ImportExportIpcDeps
  /** Paths chosen in the file dialogs (import / export). */
  grants: PathGrants
  gridFs?: GridFsDesktopDeps
  mcp?: McpIpcDependencies
  updates?: UpdateService
  trust: SenderTrust
}

/** Registers all IPC handlers on `ipcMain`. Returns a function that removes the event wiring. */
export function registerIpc({
  trust,
  windowManager,
  sessionService,
  grants,
  ...services
}: RegisterIpcOptions): () => void {
  return registerIpcWith({
    ...services,
    windows: windowManager,
    sessions: sessionService,
    ...electronFileDialogs(grants),
    transferFiles: electronTransferFiles,
    registrar: createElectronRegistrar(trust),
    broadcast: broadcastToAllWindows,
    getAppInfo
  })
}

export interface SetupMainProcessOptions extends SenderTrust {
  /** `app.getPath('userData')`. */
  userDataDir: string
  /** Absolute path of the built preload script. */
  preloadPath: string
  /** The command MCP clients run to reach Mongrove over stdio. */
  mcpStdioCommand: () => { command: string; args: string[]; env: Record<string, string> }
}

export interface MainProcessServices {
  settingsService: SettingsService
  connections: ConnectionServices
  windowManager: WindowManager
  sessionService: SessionService
  /** SmartShell sessions; close them all on quit. */
  shellService: ShellService
  /** Import / export jobs; cancel them on quit. */
  jobs: JobManager
  /** Desktop MCP server; stop it on quit. */
  mcpService: DesktopMcpService
  /** Removes event wiring (call on quit if needed). */
  dispose: () => void
}

/**
 * Creates the main-process services, loads persisted state and registers IPC. Await it inside
 * `app.whenReady()`, then open the first windows with `windowManager.openWindow()`.
 */
export async function setupMainProcess(
  options: SetupMainProcessOptions
): Promise<MainProcessServices> {
  const settingsService = new SettingsService(options.userDataDir)
  await settingsService.load()
  // safeStorage is only usable after app 'ready', which callers guarantee.
  const connections = await createConnectionServices(
    options.userDataDir,
    electronEncryptor(),
    // OIDC browser sign-in (features/auth-mechanisms.md): desktop only.
    createOidcBrowserProvider({ openExternal: (url) => shell.openExternal(url) })
  )
  const explorerService = new ExplorerService(connections.manager)
  const schemaService = new SchemaService(connections.manager)
  const schemaAnalysisService = new SchemaAnalysisService(connections.manager, {
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs
  })
  const statsService = new StatsService(connections.manager)
  const queryService = new QueryService(connections.manager, {
    // Settings › Query timeout, used when neither the tab nor the connection sets one.
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs
  })
  const documentService = new DocumentService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  // Paths chosen in the native file dialogs (import / export, bulk backups).
  const grants = new PathGrants()
  const bulkService = new BulkService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation,
    // Backups before a bulk change: only to a file chosen in `dialog:saveFile`.
    backupTarget: grantedPathBackupTarget(grants)
  })
  const aggregationService = new AggregationService(connections.manager, {
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs,
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const chartDataService = new ChartDataService(connections.manager, {
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs
  })
  const indexService = new IndexService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const usersService = new UsersService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const databaseAdminService = new DatabaseAdminService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const typedConfirmation = (connectionId: string): boolean =>
    connections.store.require(connectionId).appearance.typedConfirmation
  const serverStatus: ServerStatusIpcServices = {
    serverStatus: new ServerStatusService(connections.manager, {
      typedConfirmationRequired: typedConfirmation
    }),
    profiler: new ProfilerService(connections.manager, {
      typedConfirmationRequired: typedConfirmation
    })
  }
  const sessionService = new SessionService(options.userDataDir)
  await sessionService.load()
  // Query history (Settings › History limit) and saved queries, shared by every window.
  const historyService = new HistoryService(options.userDataDir, {
    limit: () => settingsService.get().query.historyLimit
  })
  const libraryService = new LibraryService(options.userDataDir)
  await Promise.all([historyService.load(), libraryService.load()])
  // Recent tabs of deleted connections are dropped (now and whenever the list changes).
  const connectionIds = (): string[] => connections.store.list().map((config) => config.id)
  sessionService.retainRecentTabs(connectionIds())
  const stopRetaining = connections.store.onChange(() =>
    sessionService.retainRecentTabs(connectionIds())
  )
  const shellService = createDesktopShellService(settingsService, connections)
  // Import / export (features/import-export.md): jobs owned by the app, events to every
  // window, files only where the user pointed a dialog.
  const jobs = new JobManager({
    events: {
      changed: (_owner, job) => broadcastToAllWindows(IPC_EVENTS.jobs.changed, job),
      removed: (_owner, jobId) => broadcastToAllWindows(IPC_EVENTS.jobs.removed, { jobId })
    }
  })
  const importExportService = new ImportExportService({
    jobs,
    files: new DesktopFilePorts(grants),
    providerFor: () => connections.manager,
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  // GridFS (features/gridfs.md): media links served by the mongrove-media:// protocol.
  const gridFsService = new GridFsService(connections.manager, {
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs,
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const gridFsLinks = new GridFsLinks()
  const gridFsTransfers = new TransferRegistry()
  installMediaProtocol(gridFsLinks, gridFsService)
  const windowManager = new WindowManager({
    preloadPath: options.preloadPath,
    rendererDir: options.rendererDir,
    devServerUrl: options.devServerUrl,
    sessions: sessionService,
    appearance: () => settingsService.get()
  })
  const mcp = await createDesktopMcp(options, {
    connections,
    history: historyService,
    windowManager
  })
  // Update check (features/update-check.md): notify only, never download.
  const updates = createDesktopUpdates(settingsService)
  const disposeIpc = registerIpc({
    settingsService,
    connections,
    explorerService,
    schemaService,
    schemaAnalysisService,
    statsService,
    queryService,
    documentService,
    bulkService,
    aggregationService,
    chartDataService,
    databaseAdminService,
    indexService,
    serverStatus,
    usersService,
    windowManager,
    sessionService,
    historyLibrary: { history: historyService, library: libraryService },
    shell: { shell: shellService, onStarted: (_owner, event) => watchShellOwner(event.sender?.id) },
    importExport: { service: () => importExportService, jobs, ownerOf: () => DESKTOP_JOB_OWNER },
    grants,
    gridFs: {
      service: gridFsService,
      links: gridFsLinks,
      dialogs: electronGridFsDialogs,
      transfers: gridFsTransfers,
      mediaUrl,
      emit: sendTransferProgress
    },
    mcp: { service: mcp.service, prompts: mcp.prompts, connections },
    updates: updates.service,
    trust: { rendererDir: options.rendererDir, devServerUrl: options.devServerUrl }
  })
  const stopShellWiring = [
    // Guards follow the settings (time limit of locked shells, page size of new workers).
    settingsService.onChange(() => shellService.refreshGuards()),
    // A shell cannot outlive its connection.
    connections.manager.onStatus((status) => {
      if (status.state === 'disconnected' || status.state === 'error') {
        shellService.closeConnection(status.connectionId)
        // Jobs cannot outlive their connection either.
        void jobs.cancelWhere((_owner, job) => job.connectionId === status.connectionId)
        // So do schema analyses (features/schema-analysis.md).
        void schemaAnalysisService.cancelAll(status.connectionId)
      }
    })
  ]
  const watchedOwners = new Set<number>()
  /** Closes a window's shells when its page goes away (closed, reloaded or crashed). */
  const watchShellOwner = (id: number | undefined): void => {
    if (id === undefined || watchedOwners.has(id)) return
    const contents = webContents.fromId(id)
    if (!contents || contents.isDestroyed()) return
    watchedOwners.add(id)
    const close = (): void => shellService.closeOwner(shellWindowKey(id))
    contents.once('destroyed', () => {
      watchedOwners.delete(id)
      close()
    })
    contents.on('render-process-gone', close)
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) close()
    })
  }
  const dispose = (): void => {
    stopRetaining()
    updates.dispose()
    gridFsTransfers.cancelAll()
    void schemaAnalysisService.cancelAll()
    stopShellWiring.forEach((stop) => stop())
    disposeIpc()
  }
  void mcp.service.start()
  return {
    settingsService,
    connections,
    windowManager,
    sessionService,
    shellService,
    jobs,
    mcpService: mcp.service,
    dispose
  }
}

/** The desktop MCP server: settings (token in safeStorage), prompts in the windows, history. */
async function createDesktopMcp(
  options: SetupMainProcessOptions,
  deps: { connections: ConnectionServices; history: HistoryService; windowManager: WindowManager }
): Promise<{ service: DesktopMcpService; prompts: DesktopPrompts }> {
  const settings = new McpDesktopSettingsStore(options.userDataDir, electronEncryptor())
  await settings.load()
  const prompts = new DesktopPrompts({
    confirm: mcpPromptTarget({
      windows: deps.windowManager,
      channel: IPC_EVENTS.mcp.confirmRequest,
      closedChannel: IPC_EVENTS.mcp.confirmClosed,
      broadcast: broadcastToAllWindows,
      notification: (request) => ({
        title: mainT('mcp:confirm.title', { client: request.client }),
        body: mainT('mcp:desktop.notification.confirm')
      })
    }),
    approval: mcpPromptTarget({
      windows: deps.windowManager,
      channel: IPC_EVENTS.mcp.clientApprovalRequest,
      closedChannel: IPC_EVENTS.mcp.clientApprovalClosed,
      broadcast: broadcastToAllWindows,
      notification: (request) => ({
        title: mainT('mcp:approval.title', { client: request.client }),
        body: mainT('mcp:desktop.notification.approval')
      })
    })
  })
  const { store, manager } = deps.connections
  const service = new DesktopMcpService({
    version: app.getVersion(),
    settings,
    prompts,
    connections: {
      list: () => store.list(),
      require: (id) => store.require(id),
      connect: (id) => manager.connect(id),
      getClient: (id) => manager.getClient(id)
    },
    audit: historyAuditSink(deps.history, () => store.list()),
    history: historyPort(deps.history),
    pipePath: mcpPipePath(options.userDataDir),
    pipeSecret: () => loadBridgeSecret(options.userDataDir),
    stdioCommand: options.mcpStdioCommand,
    onChange: (status) => broadcastToAllWindows(IPC_EVENTS.mcp.desktopChanged, status)
  })
  return { service, prompts }
}

/** Sends a shell event to the webContents that owns the session, and to nobody else. */
function sendShellOutput(ownerKey: string, event: ShellOutputEvent): void {
  const id = webContentsIdOf(ownerKey)
  const contents = id === undefined ? undefined : webContents.fromId(id)
  if (contents && !contents.isDestroyed()) contents.send(IPC_EVENTS.shell.output, event)
}

/** SmartShell in the desktop app: one Electron utility process per shell tab. */
function createDesktopShellService(
  settingsService: SettingsService,
  connections: ConnectionServices
): ShellService {
  const runtimeVersion = mongoshRuntimeVersion()
  return new ShellService({
    // Built next to the main bundle (out/main/shell-worker.js).
    launch: utilityLauncher(join(__dirname, 'shell-worker.js'), runtimeVersion),
    clientSettings: (connectionId, appName) =>
      connections.manager.separateClientSettings(connectionId, appName),
    batchSize: () => settingsService.get().query.pageSize,
    lockedTimeLimitMs: () => settingsService.get().shell.lockedTimeLimitMs,
    allowNewConnections: true,
    emit: sendShellOutput,
    runtimeVersion
  })
}
