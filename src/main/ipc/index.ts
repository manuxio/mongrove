import { join } from 'node:path'
import { app, BrowserWindow, ipcMain, webContents } from 'electron'
import { IPC_EVENTS } from '@shared/ipc-contract'
import type { ShellOutputEvent } from '@shared/types/shell'
import type { AppInfo } from '@shared/types/settings'
import { createConnectionServices, type ConnectionServices } from '../services/connections'
import { DatabaseAdminService } from '../services/database-admin/database-admin-service'
import { DocumentService } from '../services/documents/document-service'
import { BulkService } from '../services/bulk/bulk-service'
import { AggregationService } from '../services/aggregation/aggregation-service'
import { ExplorerService } from '../services/explorer/explorer-service'
import { SchemaService } from '../services/schema/schema-service'
import { IndexService } from '../services/indexes/index-service'
import { QueryService } from '../services/query/query-service'
import { electronEncryptor } from '../services/secrets/electron-encryptor'
import { SessionService } from '../services/session/session-service'
import { HistoryService } from '../services/history/history-service'
import { LibraryService } from '../services/library/library-service'
import { SettingsService } from '../services/settings/settings-service'
import { mongoshRuntimeVersion } from '../services/shell/runtime-version'
import { ShellService } from '../services/shell/shell-service'
import { utilityLauncher } from '../services/shell/utility-launcher'
import { WindowManager } from '../windows/window-manager'
import { electronFileDialogs } from './dialog'
import { DesktopFilePorts } from '../services/import-export/file-ports'
import { ImportExportService } from '../services/import-export/import-export-service'
import { JobManager } from '../services/import-export/job-manager'
import { PathGrants } from '../services/import-export/path-grants'
import type { ImportExportIpcDeps } from './import-export'
import { createInvokeListener, type Broadcaster, type IpcRegistrar } from './handler'
import { registerIpcWith } from './register'
import type { SenderTrust } from './sender'
import { shellWindowKey, webContentsIdOf, type ShellIpcDependencies } from './shell'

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
    systemLocale: app.getSystemLocale()
  }
}

export interface RegisterIpcOptions {
  settingsService: SettingsService
  connections: ConnectionServices
  explorerService: ExplorerService
  schemaService: SchemaService
  queryService: QueryService
  documentService: DocumentService
  bulkService: BulkService
  aggregationService: AggregationService
  databaseAdminService: DatabaseAdminService
  indexService: IndexService
  windowManager: WindowManager
  sessionService: SessionService
  historyLibrary?: { history: HistoryService; library: LibraryService }
  shell?: ShellIpcDependencies
  importExport?: ImportExportIpcDeps
  /** Paths chosen in the file dialogs (import / export). */
  grants: PathGrants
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
  const connections = await createConnectionServices(options.userDataDir, electronEncryptor())
  const explorerService = new ExplorerService(connections.manager)
  const schemaService = new SchemaService(connections.manager)
  const queryService = new QueryService(connections.manager, {
    // Settings › Query timeout, used when neither the tab nor the connection sets one.
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs
  })
  const documentService = new DocumentService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const bulkService = new BulkService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const aggregationService = new AggregationService(connections.manager, {
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs,
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const indexService = new IndexService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const databaseAdminService = new DatabaseAdminService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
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
  const grants = new PathGrants()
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
  const windowManager = new WindowManager({
    preloadPath: options.preloadPath,
    rendererDir: options.rendererDir,
    devServerUrl: options.devServerUrl,
    sessions: sessionService
  })
  const disposeIpc = registerIpc({
    settingsService,
    connections,
    explorerService,
    schemaService,
    queryService,
    documentService,
    bulkService,
    aggregationService,
    databaseAdminService,
    indexService,
    windowManager,
    sessionService,
    historyLibrary: { history: historyService, library: libraryService },
    shell: { shell: shellService, onStarted: (_owner, event) => watchShellOwner(event.sender?.id) },
    importExport: { service: () => importExportService, jobs, ownerOf: () => DESKTOP_JOB_OWNER },
    grants,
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
    stopShellWiring.forEach((stop) => stop())
    disposeIpc()
  }
  return {
    settingsService,
    connections,
    windowManager,
    sessionService,
    shellService,
    jobs,
    dispose
  }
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
