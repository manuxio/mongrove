import { IPC_EVENTS } from '@shared/ipc-contract'
import type { AppInfo } from '@shared/types/settings'
import type { FileKind } from '@shared/ipc-contract'
import type { ConnectionServices } from '../services/connections'
import type { DocumentService } from '../services/documents/document-service'
import type { ExplorerService } from '../services/explorer/explorer-service'
import type { QueryService } from '../services/query/query-service'
import type { SettingsService } from '../services/settings/settings-service'
import { registerAppIpc } from './app'
import { registerConnectionsIpc } from './connections'
import { registerDialogIpc } from './dialog-handlers'
import { registerDocumentsIpc } from './documents'
import { registerExplorerIpc } from './explorer'
import { registerQueryIpc } from './query'
import type { Broadcaster, IpcRegistrar } from './handler'
import { registerSessionIpc, type SessionStore } from './session'
import { registerSettingsIpc } from './settings'
import { registerWindowsIpc, type WindowRegistry } from './windows'

export interface IpcDependencies {
  registrar: IpcRegistrar
  broadcast: Broadcaster
  getAppInfo: () => AppInfo
  settingsService: SettingsService
  /** Optional so domain tests can register only what they exercise. */
  connections?: ConnectionServices
  showOpenDialog?: (kind: FileKind) => Promise<string | null>
  explorerService?: ExplorerService
  queryService?: QueryService
  documentService?: DocumentService
  windows?: WindowRegistry
  sessions?: SessionStore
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
  if (deps.showOpenDialog) {
    registerDialogIpc(deps.registrar, { showOpenDialog: deps.showOpenDialog })
  }
  if (deps.connections) {
    unsubscribers.push(
      registerConnectionsIpc(deps.registrar, { ...deps.connections, broadcast: deps.broadcast })
    )
  }
  if (deps.explorerService) registerExplorerIpc(deps.registrar, deps.explorerService)
  if (deps.queryService) registerQueryIpc(deps.registrar, deps.queryService)
  if (deps.documentService) registerDocumentsIpc(deps.registrar, deps.documentService)
  if (deps.windows) {
    registerWindowsIpc(deps.registrar, deps.windows)
    if (deps.sessions) {
      registerSessionIpc(deps.registrar, { windows: deps.windows, sessions: deps.sessions })
    }
  }
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
}
