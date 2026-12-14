import { app, BrowserWindow, ipcMain } from 'electron'
import type { AppInfo } from '@shared/types/settings'
import { SettingsService } from '../services/settings/settings-service'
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
  trust: SenderTrust
}

/** Registers all IPC handlers on `ipcMain`. Returns a function that removes the event wiring. */
export function registerIpc({ settingsService, trust }: RegisterIpcOptions): () => void {
  return registerIpcWith({
    registrar: createElectronRegistrar(trust),
    broadcast: broadcastToAllWindows,
    getAppInfo,
    settingsService
  })
}

export interface SetupMainProcessOptions extends SenderTrust {
  /** `app.getPath('userData')`. */
  userDataDir: string
}

export interface MainProcessServices {
  settingsService: SettingsService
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
  const dispose = registerIpc({
    settingsService,
    trust: { rendererDir: options.rendererDir, devServerUrl: options.devServerUrl }
  })
  return { settingsService, dispose }
}
