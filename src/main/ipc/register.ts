import { IPC_EVENTS } from '@shared/ipc-contract'
import type { AppInfo } from '@shared/types/settings'
import type { FileKind } from '@shared/ipc-contract'
import type { ConnectionServices } from '../services/connections'
import type { DatabaseAdminService } from '../services/database-admin/database-admin-service'
import type { DocumentService } from '../services/documents/document-service'
import type { BulkService } from '../services/bulk/bulk-service'
import { registerBulkIpc } from './bulk'
import type { AggregationService } from '../services/aggregation/aggregation-service'
import { registerAggregationIpc } from './aggregation'
import type { ExplorerService } from '../services/explorer/explorer-service'
import type { QueryService } from '../services/query/query-service'
import type { SettingsService } from '../services/settings/settings-service'
import { registerAppIpc } from './app'
import { createConnectionOps, registerConnectionsIpc } from './connections'
import { registerConnectionTransferIpc, type TransferFileAccess } from './connection-transfer'
import { ConnectionTransferService } from '../services/connections/connection-transfer'
import { registerDialogIpc } from './dialog-handlers'
import { registerDatabaseAdminIpc } from './database-admin'
import { registerDocumentsIpc } from './documents'
import { registerExplorerIpc } from './explorer'
import { registerSchemaIpc } from './schema'
import type { SchemaService } from '../services/schema/schema-service'
import { registerIndexesIpc } from './indexes'
import type { IndexService } from '../services/indexes/index-service'
import { registerQueryIpc } from './query'
import { registerHistoryLibraryIpc, type HistoryLibraryDependencies } from './history-library'
import type { Broadcaster, IpcRegistrar } from './handler'
import { registerSessionIpc, type SessionStore } from './session'
import { registerSettingsIpc } from './settings'
import { registerShellIpc, type ShellIpcDependencies } from './shell'
import { registerWindowsIpc, type WindowRegistry } from './windows'

export interface IpcDependencies {
  registrar: IpcRegistrar
  broadcast: Broadcaster
  getAppInfo: () => AppInfo
  settingsService: SettingsService
  /** Optional so domain tests can register only what they exercise. */
  connections?: ConnectionServices
  showOpenDialog?: (kind: FileKind) => Promise<string | null>
  /** Native dialogs and files of connection import/export (needs `connections`). */
  transferFiles?: TransferFileAccess
  explorerService?: ExplorerService
  schemaService?: SchemaService
  queryService?: QueryService
  documentService?: DocumentService
  bulkService?: BulkService
  aggregationService?: AggregationService
  databaseAdminService?: DatabaseAdminService
  indexService?: IndexService
  windows?: WindowRegistry
  sessions?: SessionStore
  /** Query history and saved queries (features/query-history.md, saved-queries.md). */
  historyLibrary?: Omit<HistoryLibraryDependencies, 'settings' | 'broadcast'>
  /** SmartShell sessions (features/smartshell.md). */
  shell?: ShellIpcDependencies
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
    if (deps.transferFiles) {
      const ops = createConnectionOps(deps.connections)
      const service = new ConnectionTransferService({
        store: deps.connections.store,
        secrets: deps.connections.secrets,
        save: ops.save,
        files: { mode: 'paths' }
      })
      registerConnectionTransferIpc(deps.registrar, { service, files: deps.transferFiles })
    }
  }
  if (deps.explorerService) registerExplorerIpc(deps.registrar, deps.explorerService)
  if (deps.schemaService) registerSchemaIpc(deps.registrar, deps.schemaService)
  if (deps.queryService) registerQueryIpc(deps.registrar, deps.queryService)
  if (deps.documentService) registerDocumentsIpc(deps.registrar, deps.documentService)
  if (deps.bulkService) registerBulkIpc(deps.registrar, deps.bulkService)
  if (deps.aggregationService) {
    registerAggregationIpc(deps.registrar, deps.aggregationService)
  }
  if (deps.databaseAdminService) {
    registerDatabaseAdminIpc(deps.registrar, deps.databaseAdminService)
  }
  if (deps.indexService) registerIndexesIpc(deps.registrar, deps.indexService)
  if (deps.shell) registerShellIpc(deps.registrar, deps.shell)
  if (deps.historyLibrary) {
    unsubscribers.push(
      registerHistoryLibraryIpc(deps.registrar, {
        ...deps.historyLibrary,
        settings: deps.settingsService,
        broadcast: deps.broadcast
      })
    )
  }
  if (deps.windows) {
    registerWindowsIpc(deps.registrar, deps.windows)
    if (deps.sessions) {
      registerSessionIpc(deps.registrar, { windows: deps.windows, sessions: deps.sessions })
    }
  }
  return () => unsubscribers.forEach((unsubscribe) => unsubscribe())
}
