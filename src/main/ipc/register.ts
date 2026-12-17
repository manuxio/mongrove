import { IPC_EVENTS } from '@shared/ipc-contract'
import type { AppInfo } from '@shared/types/settings'
import type { FileKind } from '@shared/ipc-contract'
import type { SaveFileRequest } from '@shared/types/import-export'
import { registerImportExportIpc, type ImportExportIpcDeps } from './import-export'
import type { ConnectionServices } from '../services/connections'
import type { DatabaseAdminService } from '../services/database-admin/database-admin-service'
import type { DocumentService } from '../services/documents/document-service'
import type { BulkService } from '../services/bulk/bulk-service'
import { registerBulkIpc } from './bulk'
import type { AggregationService } from '../services/aggregation/aggregation-service'
import { registerAggregationIpc } from './aggregation'
import type { ChartDataService } from '../services/charts/chart-data-service'
import { registerChartsIpc } from './charts'
import type { ExplorerService } from '../services/explorer/explorer-service'
import type { QueryService } from '../services/query/query-service'
import type { SettingsService } from '../services/settings/settings-service'
import { registerAppIpc } from './app'
import { createConnectionOps, registerConnectionsIpc } from './connections'
import { registerConnectionTransferIpc, type TransferFileAccess } from './connection-transfer'
import { ConnectionTransferService } from '../services/connections/connection-transfer'
import { registerDialogIpc } from './dialog-handlers'
import { registerDatabaseAdminIpc } from './database-admin'
import { registerSshHostKeysIpc } from './ssh-host-keys'
import { registerDocumentsIpc } from './documents'
import { registerExplorerIpc } from './explorer'
import { registerSchemaIpc } from './schema'
import type { SchemaService } from '../services/schema/schema-service'
import type { SchemaAnalysisService } from '../services/schema/schema-analysis-service'
import type { StatsService } from '../services/stats/stats-service'
import { registerStatsIpc } from './stats'
import { registerIndexesIpc } from './indexes'
import type { IndexService } from '../services/indexes/index-service'
import { registerUsersIpc } from './users'
import type { UsersService } from '../services/users/users-service'
import { registerQueryIpc } from './query'
import { registerServerStatusIpc, type ServerStatusIpcServices } from './server-status'
import { registerMcpIpc, type McpIpcDependencies } from './mcp'
import { registerHistoryLibraryIpc, type HistoryLibraryDependencies } from './history-library'
import type { Broadcaster, IpcRegistrar } from './handler'
import { registerSessionIpc, type SessionStore } from './session'
import { registerSettingsIpc } from './settings'
import { registerShellIpc, type ShellIpcDependencies } from './shell'
import { registerWindowsIpc, type WindowRegistry } from './windows'
import { registerGridFsDesktopIpc, type GridFsDesktopDeps } from './gridfs'
import { registerUpdatesIpc } from './updates'
import type { UpdateService } from '../services/updates/update-service'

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
  showSaveDialog?: (request: SaveFileRequest) => Promise<string | null>
  showOpenDirectory?: () => Promise<string | null>
  explorerService?: ExplorerService
  schemaService?: SchemaService
  /** Schema analysis (features/schema-analysis.md); needs `schemaService`. */
  schemaAnalysisService?: SchemaAnalysisService
  /** Database and collection statistics (features/database-statistics.md). */
  statsService?: StatsService
  queryService?: QueryService
  documentService?: DocumentService
  bulkService?: BulkService
  aggregationService?: AggregationService
  /** Documents of the Chart view (features/query-charts.md). */
  chartDataService?: ChartDataService
  databaseAdminService?: DatabaseAdminService
  indexService?: IndexService
  /** Server status, current operations and profiler (features/server-status.md). */
  serverStatus?: ServerStatusIpcServices
  /** MongoDB users and roles (features/users-and-roles.md). */
  usersService?: UsersService
  windows?: WindowRegistry
  sessions?: SessionStore
  /** Query history and saved queries (features/query-history.md, saved-queries.md). */
  historyLibrary?: Omit<HistoryLibraryDependencies, 'settings' | 'broadcast'>
  /** SmartShell sessions (features/smartshell.md). */
  shell?: ShellIpcDependencies
  /** Import / export jobs (features/import-export.md). */
  importExport?: ImportExportIpcDeps
  /** GridFS buckets (features/gridfs.md). */
  gridFs?: GridFsDesktopDeps
  /** Desktop MCP server (features/mcp-server.md). */
  mcp?: McpIpcDependencies
  /** Desktop update check (features/update-check.md). */
  updates?: UpdateService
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
    registerDialogIpc(deps.registrar, {
      showOpenDialog: deps.showOpenDialog,
      ...(deps.showSaveDialog ? { showSaveDialog: deps.showSaveDialog } : {}),
      ...(deps.showOpenDirectory ? { showOpenDirectory: deps.showOpenDirectory } : {})
    })
  }
  if (deps.connections) {
    unsubscribers.push(
      registerConnectionsIpc(deps.registrar, { ...deps.connections, broadcast: deps.broadcast })
    )
    registerSshHostKeysIpc(deps.registrar, deps.connections.knownHosts)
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
  if (deps.schemaService) {
    registerSchemaIpc(deps.registrar, deps.schemaService, deps.schemaAnalysisService)
  }
  if (deps.statsService) registerStatsIpc(deps.registrar, deps.statsService)
  if (deps.queryService) registerQueryIpc(deps.registrar, deps.queryService)
  if (deps.documentService) registerDocumentsIpc(deps.registrar, deps.documentService)
  if (deps.bulkService) registerBulkIpc(deps.registrar, deps.bulkService)
  if (deps.aggregationService) {
    registerAggregationIpc(deps.registrar, deps.aggregationService)
  }
  if (deps.chartDataService) registerChartsIpc(deps.registrar, deps.chartDataService)
  if (deps.databaseAdminService) {
    registerDatabaseAdminIpc(deps.registrar, deps.databaseAdminService)
  }
  if (deps.indexService) registerIndexesIpc(deps.registrar, deps.indexService)
  if (deps.serverStatus) registerServerStatusIpc(deps.registrar, deps.serverStatus)
  if (deps.usersService) registerUsersIpc(deps.registrar, deps.usersService)
  if (deps.shell) registerShellIpc(deps.registrar, deps.shell)
  if (deps.importExport) registerImportExportIpc(deps.registrar, deps.importExport)
  if (deps.gridFs) registerGridFsDesktopIpc(deps.registrar, deps.gridFs)
  if (deps.mcp) registerMcpIpc(deps.registrar, deps.mcp)
  if (deps.updates) registerUpdatesIpc(deps.registrar, deps.updates)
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
