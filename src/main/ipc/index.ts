import { app, BrowserWindow, ipcMain } from 'electron'
import type { AppInfo } from '@shared/types/settings'
import { createConnectionServices, type ConnectionServices } from '../services/connections'
import { ExplorerService } from '../services/explorer/explorer-service'
import { QueryService } from '../services/query/query-service'
import { electronEncryptor } from '../services/secrets/electron-encryptor'
import { SettingsService } from '../services/settings/settings-service'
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
  trust: SenderTrust
}

/** Registers all IPC handlers on `ipcMain`. Returns a function that removes the event wiring. */
export function registerIpc({ trust, ...services }: RegisterIpcOptions): () => void {
  return registerIpcWith({
    ...services,
    showOpenDialog: electronShowOpenDialog,
    registrar: createElectronRegistrar(trust),
    broadcast: broadcastToAllWindows,
    getAppInfo
  })
}

export interface SetupMainProcessOptions extends SenderTrust {
  /** `app.getPath('userData')`. */
  userDataDir: string
}

export interface MainProcessServices {
  settingsService: SettingsService
  connections: ConnectionServices
  /** Removes event wiring (call on quit if needed). */
  dispose: () => void
}

/**
 * Creates the main-process services, loads persisted state and registers IPC. Await it inside
 * `app.whenReady()` before creating the first window.
 */
export async function setupMainProcess(
  options: SetupMainProcessOptions
): Promise<MainProcessServices> {
  const settingsService = new SettingsService(options.userDataDir)
  await settingsService.load()
  // safeStorage is only usable after app 'ready', which callers guarantee.
  const connections = await createConnectionServices(options.userDataDir, electronEncryptor())
  const explorerService = new ExplorerService(connections.manager)
  const queryService = new QueryService(connections.manager)
  const dispose = registerIpc({
    settingsService,
    connections,
    explorerService,
    queryService,
    trust: { rendererDir: options.rendererDir, devServerUrl: options.devServerUrl }
  })
  return { settingsService, connections, dispose }
}
