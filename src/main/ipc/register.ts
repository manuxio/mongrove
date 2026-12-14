import { IPC_EVENTS } from '@shared/ipc-contract'
import type { AppInfo } from '@shared/types/settings'
import type { SettingsService } from '../services/settings/settings-service'
import { registerAppIpc } from './app'
import type { Broadcaster, IpcRegistrar } from './handler'
import { registerSettingsIpc } from './settings'

export interface IpcDependencies {
  registrar: IpcRegistrar
  broadcast: Broadcaster
  getAppInfo: () => AppInfo
  settingsService: SettingsService
}

/**
 * Registers every domain's handlers and wires main → renderer events. Electron-free, so it is
 * testable with a fake registrar. Returns a function that removes the event wiring.
 */
export function registerIpcWith(deps: IpcDependencies): () => void {
  registerAppIpc(deps.registrar, deps.getAppInfo)
  registerSettingsIpc(deps.registrar, deps.settingsService)

  const unsubscribers = [
    deps.settingsService.onChange((settings) =>
      deps.broadcast(IPC_EVENTS.settings.changed, settings)
    )
  ]
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
}
