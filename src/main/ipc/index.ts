import { app, BrowserWindow, ipcMain } from 'electron'
import type { AppInfo } from '@shared/types/settings'
import { createConnectionServices, type ConnectionServices } from '../services/connections'
import { DocumentService } from '../services/documents/document-service'
import { ExplorerService } from '../services/explorer/explorer-service'
import { QueryService } from '../services/query/query-service'
import { electronEncryptor } from '../services/secrets/electron-encryptor'
import { SessionService } from '../services/session/session-service'
import { SettingsService } from '../services/settings/settings-service'
import { WindowManager } from '../windows/window-manager'
import { electronShowOpenDialog } from './dialog'
import { createInvokeListener, type Broadcaster, type IpcRegistrar } from './handler'
import { registerIpcWith } from './register'
import type { SenderTrust } from './sender'

export type { SenderTrust } from './sender'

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
  queryService: QueryService
  documentService: DocumentService
  windowManager: WindowManager
  sessionService: SessionService
  trust: SenderTrust
}

/** Registers all IPC handlers on `ipcMain`. Returns a function that removes the event wiring. */
export function registerIpc({
  trust,
  windowManager,
  sessionService,
  ...services
}: RegisterIpcOptions): () => void {
  return registerIpcWith({
    ...services,
    windows: windowManager,
    sessions: sessionService,
    showOpenDialog: electronShowOpenDialog,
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
  const queryService = new QueryService(connections.manager, {
    // Settings › Query timeout, used when neither the tab nor the connection sets one.
    defaultMaxTimeMS: () => settingsService.get().query.defaultTimeoutMs
  })
  const documentService = new DocumentService(connections.manager, {
    typedConfirmationRequired: (connectionId) =>
      connections.store.require(connectionId).appearance.typedConfirmation
  })
  const sessionService = new SessionService(options.userDataDir)
  await sessionService.load()
  // Recent tabs of deleted connections are dropped (now and whenever the list changes).
  const connectionIds = (): string[] => connections.store.list().map((config) => config.id)
  sessionService.retainRecentTabs(connectionIds())
  const stopRetaining = connections.store.onChange(() =>
    sessionService.retainRecentTabs(connectionIds())
  )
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
    queryService,
    documentService,
    windowManager,
    sessionService,
    trust: { rendererDir: options.rendererDir, devServerUrl: options.devServerUrl }
  })
  const dispose = (): void => {
    stopRetaining()
    disposeIpc()
  }
  return { settingsService, connections, windowManager, sessionService, dispose }
}
