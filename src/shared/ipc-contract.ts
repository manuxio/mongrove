/**
 * Typed IPC contract between main, preload and renderer.
 *
 * - `InvokeContract`: request/response channels (`ipcRenderer.invoke` → `ipcMain.handle`).
 * - `EventContract`: events pushed by main to renderers (`webContents.send` → `ipcRenderer.on`).
 * - `MongroveApi`: the object exposed as `window.api` by the preload.
 *
 * Adding a domain: add its channel names to `IPC` / `IPC_EVENTS`, its entries to the two
 * contract maps, a section to `MongroveApi`, the handlers in `src/main/ipc/<domain>.ts` and
 * the bindings in `src/preload/index.ts`.
 *
 * BSON convention: any request or response that contains BSON values (documents, filters,
 * ids…) is typed as `EjsonPayload` (or contains `EjsonPayload` fields) both here and in
 * `MongroveApi`. The sender encodes with `toIpc` and the receiver decodes with `fromIpc`
 * (`src/shared/bson-serialize.ts`). The renderer does the encoding/decoding itself, because
 * `contextBridge` strips prototypes and would turn BSON class instances into plain objects.
 * Plain JSON values (such as settings) are sent as they are.
 *
 * Errors: handlers return an `IpcResult` envelope; the preload unwraps it and rejects with an
 * `IpcError` (see `src/shared/types/ipc.ts`), which carries an i18n error code.
 */
import type {
  ConnectionConfig,
  ConnectionSecretsPatch,
  ConnectionStatus,
  ConnectionTestResult,
  SavedConnection
} from './types/connection'
import type {
  ExportConnectionsRequest,
  ExportConnectionsResponse,
  ImportApplyRequest,
  ImportApplyResponse,
  ImportOpenFileRequest,
  ImportPreview,
  ConnectionImportPreviewRequest
} from './types/connection-transfer'
import type {
  RemoveHostKeyRequest,
  TrustHostKeyRequest,
  TrustedHostKey
} from './types/ssh-host-keys'
import type { CollectionRef, DatabaseContents, DatabaseInfo, IndexInfo } from './types/explorer'
import type { SchemaSample, SchemaSampleRequest } from './types/schema-sample'
import type {
  SchemaAnalysis,
  SchemaAnalysisProgress,
  SchemaAnalysisRequest,
  SchemaOperationRequest
} from './types/schema-analysis'
import type { CollectionStats, DatabaseStats } from './types/stats'
import type {
  CancelRequest,
  CountRequest,
  CountResponse,
  ExplainRequest,
  ExplainResponse,
  FindRequest,
  FindResponse,
  NextGroupRequest
} from './types/query'
import type {
  AddRecentTabsRequest,
  OpenWindowRequest,
  RecentConnectionTabs,
  RecentTabsRequest,
  TabMovedRequest,
  TabRemovedEvent,
  WindowSession
} from './types/session'
import type { AppInfo, Settings, SettingsPatch } from './types/settings'
import type { TitleBarColorsRequest } from './types/window-chrome'
import type { UpdateSkipRequest, UpdateStatus } from './types/updates'
import type {
  DeleteDocumentsRequest,
  DeleteDocumentsResponse,
  InsertDocumentsRequest,
  InsertDocumentsResponse,
  ReplaceDocumentsRequest,
  ReplaceDocumentsResponse
} from './types/documents'
import type { PasteDocumentsRequest, PasteDocumentsResponse } from './types/paste'
import type {
  AggregateCountRequest,
  AggregateCountResponse,
  AggregateExplainRequest,
  AggregateExplainResponse,
  AggregateRequest,
  AggregateResponse,
  AggregateWriteRequest,
  AggregateWriteResponse,
  AggregationCancelRequest,
  StagePreviewRequest,
  StagePreviewResponse
} from './types/aggregation'
import type { ChartCancelRequest, ChartReadRequest, ChartReadResponse } from './types/charts'
import type {
  BulkBackupRequest,
  BulkBackupResponse,
  BulkCancelRequest,
  BulkCountRequest,
  BulkCountResponse,
  BulkDeleteRequest,
  BulkDeleteResponse,
  BulkPreviewRequest,
  BulkPreviewResponse,
  BulkProgress,
  BulkProgressRequest,
  BulkUpdateRequest,
  BulkUpdateResponse
} from './types/bulk'
import type {
  CollectionOptionsInfo,
  CreateCollectionRequest,
  DropCollectionRequest,
  DropDatabaseRequest,
  RenameCollectionRequest,
  SetValidationRequest
} from './types/database-admin'
import type {
  CancelIndexBuildRequest,
  CreateIndexRequest,
  CreateIndexResponse,
  DropIndexRequest,
  ListIndexDetailsResponse,
  SetIndexHiddenRequest
} from './types/indexes'
import type {
  CreateUserRequest,
  DropRoleRequest,
  DropUserRequest,
  ListRolesRequest,
  ListRolesResponse,
  ListUsersResponse,
  RoleDetails,
  RoleNameRef,
  SaveRoleRequest,
  UpdateUserRequest,
  UserDetails,
  UserRef,
  UserRolesRequest,
  UsersScope
} from './types/users'
import type {
  AddUserRequest,
  AdminGroup,
  Assignment,
  DeleteGroupRequest,
  KnownUser,
  LinkProviderNameRequest,
  SaveGroupRequest,
  SetGroupMembersRequest,
  RemoveUserRequest,
  CreateLocalUserRequest,
  CreateLocalUserResponse,
  LocalUserRequest,
  ResetLocalPasswordResponse,
  SetLocalUserDisabledRequest,
  SetAssignmentRequest,
  SetShellGrantRequest,
  UploadFileRequest,
  UploadFileResponse,
  UnreadableSecrets
} from './types/auth'
import type {
  CreateMcpTokenRequest,
  CreateMcpTokenResponse,
  McpActivityEntry,
  McpActivityQuery,
  McpAdminRevokeRequest,
  McpClientApprovalAnswer,
  McpClientApprovalRequest,
  McpClientNameRequest,
  McpConfirmAnswer,
  McpConfirmClosed,
  McpConfirmRequest,
  McpCredentialsOverview,
  McpDesktopStatus,
  McpDesktopUpdate,
  McpGrantInfo,
  McpIdRequest,
  McpPendingPrompts,
  McpStatus,
  McpTokenInfo,
  SetMcpConnectionSettingsRequest,
  SetMcpEnabledRequest
} from './types/mcp'
import type {
  HistoryChange,
  HistoryEntry,
  ImportHistoryRequest,
  ImportHistoryResponse,
  NewHistoryEntry,
  RemoveHistoryEntriesRequest,
  UpdateHistoryEntryRequest
} from './types/history'
import type {
  DeleteSavedQueryRequest,
  Library,
  SavePipelineRequest,
  SaveQueryRequest,
  SaveScriptRequest,
  SavedPipeline,
  SavedQuery,
  SavedScript,
  SetDefaultQueryRequest
} from './types/library'
import type {
  ShellCompleteRequest,
  ShellCompletion,
  ShellEvaluateRequest,
  ShellEvaluateResponse,
  ShellOutputEvent,
  ShellSessionRequest,
  ShellSetLockedRequest,
  ShellSetLockedResponse,
  ShellStartRequest,
  ShellStartResponse
} from './types/shell'
import type {
  CurrentOpRequest,
  CurrentOpResponse,
  KillOpRequest,
  ProfilerStatus,
  ServerStatusSnapshot,
  SetProfilingLevelRequest,
  SlowQueriesRequest,
  SlowQueriesResponse
} from './types/server-status'
import type {
  ExportPreviewRequest,
  ExportPreviewResponse,
  ExportRequest,
  ImportPreviewRequest,
  ImportPreviewResponse,
  ImportRequest,
  JobIdRequest,
  JobInfo,
  JobRemovedEvent,
  SaveFileRequest,
  StartJobResponse
} from './types/import-export'
import type {
  BucketRef,
  GridFsCountRequest,
  GridFsCountResponse,
  GridFsDeleteRequest,
  GridFsDeleteResponse,
  GridFsDownloadRequest,
  GridFsFileRequest,
  GridFsLinkRequest,
  GridFsLinkResponse,
  GridFsListRequest,
  GridFsListResponse,
  GridFsRenameRequest,
  GridFsStats,
  GridFsTextPreview,
  GridFsTransferProgress,
  GridFsTransferRequest,
  GridFsTransferResult,
  GridFsUploadLinkRequest,
  GridFsUploadLinkResponse,
  GridFsUploadRequest
} from './types/gridfs'
import type { EjsonPayload } from './bson-serialize'

export interface SaveConnectionRequest {
  config: ConnectionConfig
  secrets: ConnectionSecretsPatch
}

export interface TestConnectionRequest {
  config: ConnectionConfig
  /** Secrets typed in the dialog; missing ones are taken from the stored connection `config.id`. */
  secrets: ConnectionSecretsPatch
}

/** `data`: files to import (JSON, NDJSON, CSV, BSON); `metadata`: a mongodump metadata file. */
export type FileKind = 'pem' | 'sshKey' | 'any' | 'data' | 'metadata'

export interface OpenFileRequest {
  kind: FileKind
}

export interface ConnectionIdRequest {
  connectionId: string
}

export interface DatabaseRef {
  connectionId: string
  database: string
}

/** Invoke channel names. */
export const IPC = {
  app: {
    getInfo: 'app:getInfo'
  },
  settings: {
    get: 'settings:get',
    set: 'settings:set'
  },
  /** Query history (features/query-history.md), shared by all windows; per user in server mode. */
  history: {
    list: 'history:list',
    add: 'history:add',
    update: 'history:update',
    remove: 'history:remove',
    clear: 'history:clear',
    import: 'history:import'
  },
  /** Saved and default queries (features/saved-queries.md); per user in server mode. */
  library: {
    get: 'library:get',
    save: 'library:save',
    /** Saved aggregation pipelines (features/aggregation-editor.md); deleted with `delete`. */
    savePipeline: 'library:savePipeline',
    /** Saved SmartShell scripts (features/smartshell.md); deleted with `delete`. */
    saveScript: 'library:saveScript',
    delete: 'library:delete',
    setDefault: 'library:setDefault'
  },
  dialog: {
    openFile: 'dialog:openFile',
    /** Native save dialog (export target); desktop only. */
    saveFile: 'dialog:saveFile',
    /** Native folder picker (export target); desktop only. */
    openDirectory: 'dialog:openDirectory'
  },
  connections: {
    list: 'connections:list',
    save: 'connections:save',
    delete: 'connections:delete',
    duplicate: 'connections:duplicate',
    test: 'connections:test',
    connect: 'connections:connect',
    disconnect: 'connections:disconnect',
    /** "Reconnect now" on a lost or failed connection (features/error-states.md). */
    reconnect: 'connections:reconnect',
    statuses: 'connections:statuses'
  },
  /** Trusted SSH host keys (features/ssh-host-keys.md). */
  sshHostKeys: {
    list: 'sshHostKeys:list',
    /** Trusts (or, with `replace`, replaces) a key the host presented in a failed attempt. */
    trust: 'sshHostKeys:trust',
    remove: 'sshHostKeys:remove'
  },
  /** Connection import and export (features/connection-import-export.md). */
  connectionTransfer: {
    /** Desktop only: native open dialog, then a preview (null if cancelled). */
    openImportFile: 'connectionTransfer:openImportFile',
    /** Preview of pasted text or of a file read by the browser (server mode). */
    preview: 'connectionTransfer:preview',
    apply: 'connectionTransfer:apply',
    /** Desktop: native save dialog; server mode: the content to download. */
    export: 'connectionTransfer:export'
  },
  explorer: {
    listDatabases: 'explorer:listDatabases',
    databaseContents: 'explorer:databaseContents',
    listIndexes: 'explorer:listIndexes',
    /** Estimated number of documents of a collection (status bar). */
    estimatedCount: 'explorer:estimatedCount'
  },
  /** Field names sampled from a collection (autocompletion in the query fields). */
  schema: {
    sample: 'schema:sample',
    /** Schema analysis of a sample (features/schema-analysis.md). */
    analyze: 'schema:analyze',
    /** Documents read so far by a running analysis (polled). */
    analysisProgress: 'schema:analysisProgress',
    cancelAnalysis: 'schema:cancelAnalysis'
  },
  /** Database and collection statistics (features/database-statistics.md). */
  stats: {
    database: 'stats:database',
    collection: 'stats:collection'
  },
  windows: {
    /** This window's id (BrowserWindow id). */
    current: 'windows:current',
    open: 'windows:open',
    /** A window received a dragged tab: main tells the source window to drop it. */
    tabMoved: 'windows:tabMoved',
    /** Desktop only: colours of the caption-button overlay (features/frameless-window.md). */
    setTitleBarColors: 'windows:setTitleBarColors'
  },
  session: {
    /** This window's session to restore (null for a fresh window). */
    load: 'session:load',
    /** Saves this window's session (called continuously, debounced by the renderer). */
    save: 'session:save',
    /** Tabs of a disconnected connection, shared by all windows (peek, not removed). */
    recentTabs: 'session:recentTabs',
    /** Merges tabs of a connection being disconnected into its recent tabs. */
    addRecentTabs: 'session:addRecentTabs',
    clearRecentTabs: 'session:clearRecentTabs'
  },
  /** Server mode only, global admins only. */
  admin: {
    listUsers: 'admin:listUsers',
    addUser: 'admin:addUser',
    removeUser: 'admin:removeUser',
    listAssignments: 'admin:listAssignments',
    setAssignment: 'admin:setAssignment',
    setShellGrant: 'admin:setShellGrant',
    listGroups: 'admin:listGroups',
    /** Connections whose stored secrets cannot be decrypted with the server's key. */
    unreadableSecrets: 'admin:unreadableSecrets',
    saveGroup: 'admin:saveGroup',
    deleteGroup: 'admin:deleteGroup',
    setGroupMembers: 'admin:setGroupMembers',
    linkProviderName: 'admin:linkProviderName',
    /** Uploads a TLS/SSH file; the returned ref replaces a local path in the config. */
    uploadFile: 'admin:uploadFile',
    /** Local accounts (`MONGROVE_AUTH=local`, features/local-auth.md). */
    createLocalUser: 'admin:createLocalUser',
    resetLocalPassword: 'admin:resetLocalPassword',
    resetLocalTotp: 'admin:resetLocalTotp',
    setLocalUserDisabled: 'admin:setLocalUserDisabled'
  },
  query: {
    find: 'query:find',
    /** Next group of a page read in groups (features/progressive-results.md). */
    findNext: 'query:findNext',
    count: 'query:count',
    explain: 'query:explain',
    cancel: 'query:cancel'
  },
  /** Document editing (features/document-editing.md). */
  documents: {
    insert: 'documents:insert',
    replace: 'documents:replace',
    delete: 'documents:delete',
    /** One batch of pasted documents (features/paste-documents.md). */
    paste: 'documents:paste'
  },
  /** Aggregation editor (features/aggregation-editor.md). */
  aggregation: {
    aggregate: 'aggregation:aggregate',
    /** Next group of a page read in groups (features/progressive-results.md). */
    aggregateNext: 'aggregation:aggregateNext',
    preview: 'aggregation:preview',
    count: 'aggregation:count',
    explain: 'aggregation:explain',
    /** Pipelines ending with $out / $merge, after confirmation (write access). */
    write: 'aggregation:write',
    cancel: 'aggregation:cancel'
  },
  /** Documents of the Chart view (features/query-charts.md). */
  charts: {
    read: 'charts:read',
    cancel: 'charts:cancel'
  },
  /** Bulk changes by query (features/bulk-changes.md). */
  bulk: {
    preview: 'bulk:preview',
    update: 'bulk:update',
    delete: 'bulk:delete',
    cancel: 'bulk:cancel',
    /** Live number of matching documents while the filter is edited. */
    count: 'bulk:count',
    /** State of a running batched change (polled). */
    progress: 'bulk:progress',
    /** The matching documents to a file before a change. */
    backup: 'bulk:backup'
  },
  /** Databases and collections (features/database-management.md). */
  databaseAdmin: {
    /** Creates a collection, capped collection or view (and so a new database). */
    createCollection: 'databaseAdmin:createCollection',
    dropDatabase: 'databaseAdmin:dropDatabase',
    dropCollection: 'databaseAdmin:dropCollection',
    renameCollection: 'databaseAdmin:renameCollection',
    /** Type, capped options, view source and validation rules of a collection. */
    collectionOptions: 'databaseAdmin:collectionOptions',
    /** Changes the validation rules (`collMod`). */
    setValidation: 'databaseAdmin:setValidation'
  },
  /** Index management (features/indexes.md). */
  indexes: {
    list: 'indexes:list',
    create: 'indexes:create',
    drop: 'indexes:drop',
    setHidden: 'indexes:setHidden',
    /** killOp of an index build in progress. */
    cancelBuild: 'indexes:cancelBuild'
  },
  /** MongoDB users and roles (features/users-and-roles.md). */
  users: {
    list: 'users:list',
    get: 'users:get',
    create: 'users:create',
    update: 'users:update',
    grantRoles: 'users:grantRoles',
    revokeRoles: 'users:revokeRoles',
    drop: 'users:drop',
    listRoles: 'users:listRoles',
    getRole: 'users:getRole',
    createRole: 'users:createRole',
    updateRole: 'users:updateRole',
    dropRole: 'users:dropRole'
  },
  /** MCP server (features/mcp-server.md). Server mode only for now. */
  mcp: {
    status: 'mcp:status',
    listTokens: 'mcp:listTokens',
    createToken: 'mcp:createToken',
    revokeToken: 'mcp:revokeToken',
    listGrants: 'mcp:listGrants',
    revokeGrant: 'mcp:revokeGrant',
    /** The user's answer to a write confirmation (`mcp:confirmRequest`). */
    answerConfirmation: 'mcp:answerConfirmation',
    /** Admins: the server-wide switch. */
    setEnabled: 'mcp:setEnabled',
    /** Admins: level, exposed databases and write confirmation of a connection. */
    setConnectionSettings: 'mcp:setConnectionSettings',
    /** Admins: database names of a connection, to choose the exposed ones. */
    connectionDatabases: 'mcp:connectionDatabases',
    /** Admins: every token and grant of every user. */
    listAllCredentials: 'mcp:listAllCredentials',
    adminRevoke: 'mcp:adminRevoke',
    /** Admins: the activity log, newest first. */
    listActivity: 'mcp:listActivity',
    /** Desktop: Settings › MCP server (state, port, limits, clients). */
    desktopStatus: 'mcp:desktopStatus',
    desktopUpdate: 'mcp:desktopUpdate',
    /** Desktop: the bearer token of the local HTTP server (show / copy). */
    revealToken: 'mcp:revealToken',
    /** Desktop: a new token; clients using the old one are refused. */
    rotateToken: 'mcp:rotateToken',
    /** Desktop: forgets an allowed client; its open sessions are closed. */
    revokeClient: 'mcp:revokeClient',
    /** Desktop: the user's answer to `mcp:clientApprovalRequest`. */
    answerClientApproval: 'mcp:answerClientApproval',
    /** Desktop: confirmations and approvals shown now (a window that just opened). */
    pendingPrompts: 'mcp:pendingPrompts'
  },
  /**
   * SmartShell (features/smartshell.md). Sessions belong to the window (server mode: the
   * browser tab) that started them; the other channels carry only the session id.
   */
  shell: {
    start: 'shell:start',
    evaluate: 'shell:evaluate',
    /** Autocompletion of the code up to the cursor. */
    complete: 'shell:complete',
    /** The tab was locked or unlocked (read-only guard). */
    setLocked: 'shell:setLocked',
    /** Stop: interrupt the running code (the worker is restarted if it does not stop). */
    interrupt: 'shell:interrupt',
    /** A new worker: the session state is lost. */
    restart: 'shell:restart',
    close: 'shell:close'
  },
  /** Server status and current operations (features/server-status.md). */
  serverStatus: {
    /** One sample: header, indicators, counters and replica set members. */
    overview: 'serverStatus:overview',
    /** The full `serverStatus` output, canonical EJSON. */
    raw: 'serverStatus:raw',
    currentOp: 'serverStatus:currentOp',
    /** Kills an operation after confirmation (write access). */
    killOp: 'serverStatus:killOp'
  },
  /** Profiler and slow queries (features/profiler.md). */
  profiler: {
    status: 'profiler:status',
    /** Changes the profiling level and slowms after confirmation (write access). */
    setLevel: 'profiler:setLevel',
    /** Entries of `system.profile`. */
    slowQueries: 'profiler:slowQueries'
  },
  /** Import / export (features/import-export.md): start jobs and previews. */
  importExport: {
    export: 'importExport:export',
    import: 'importExport:import',
    previewExport: 'importExport:previewExport',
    previewImport: 'importExport:previewImport'
  },
  /** Background jobs (import / export); per user in server mode. */
  jobs: {
    list: 'jobs:list',
    cancel: 'jobs:cancel',
    /** Removes a finished job from the list (and its download in server mode). */
    dismiss: 'jobs:dismiss'
  },
  /** GridFS buckets (features/gridfs.md). */
  gridfs: {
    list: 'gridfs:list',
    count: 'gridfs:count',
    /** Number of files and total size of a bucket (null when unknown). */
    stats: 'gridfs:stats',
    /** The first bytes of a file as text (preview). */
    previewText: 'gridfs:previewText',
    /** A short-lived URL streaming one file (media playback, server-mode downloads). */
    createLink: 'gridfs:createLink',
    delete: 'gridfs:delete',
    rename: 'gridfs:rename',
    /** Desktop only: save files through a native dialog, with progress events. */
    download: 'gridfs:download',
    /** Desktop only: upload files picked in a native dialog, with progress events. */
    upload: 'gridfs:upload',
    /** Desktop only: stops a running download or upload. */
    cancelTransfer: 'gridfs:cancelTransfer',
    /** Server mode only: a one-time URL to POST a file to. */
    createUploadLink: 'gridfs:createUploadLink'
  },
  /** Desktop only: the update check (features/update-check.md). Never downloads anything. */
  updates: {
    status: 'updates:status',
    /** Checks GitHub Releases now (Settings › About), whatever the automatic setting. */
    check: 'updates:check',
    /** "Skip this version": no status bar notice until a newer version comes out. */
    skip: 'updates:skip'
  }
} as const

/** Event channel names (main → renderer). */
export const IPC_EVENTS = {
  settings: {
    changed: 'settings:changed'
  },
  history: {
    /** The query history changed (any window; server mode: the user's own tabs). */
    changed: 'history:changed'
  },
  library: {
    /** Saved or default queries changed (any window; server mode: the user's own tabs). */
    changed: 'library:changed'
  },
  connections: {
    /** The list of saved connections changed (any window). */
    changed: 'connections:changed',
    /** A live connection changed state. */
    status: 'connections:status'
  },
  app: {
    /** The app menu asks the focused window to open Settings. */
    openSettings: 'app:openSettings'
  },
  access: {
    /**
     * Server mode: the current user's effective access changed (assignments, groups or
     * admin status). The renderer reloads the user and the connection list; tabs of
     * connections no longer listed lose access.
     */
    changed: 'access:changed'
  },
  tabs: {
    /** The tab was moved to another window: remove it here without closing its state. */
    removed: 'tabs:removed'
  },
  mcp: {
    /** A write by an MCP client waits for this user's answer (most recently active tab). */
    confirmRequest: 'mcp:confirmRequest',
    /** A confirmation is no longer pending (answered, timed out or cancelled). */
    confirmClosed: 'mcp:confirmClosed',
    /** The MCP switch, the user's tokens or grants changed: reload them. */
    changed: 'mcp:changed',
    /** Desktop: the MCP server state changed (settings, clients, running state). */
    desktopChanged: 'mcp:desktopChanged',
    /** Desktop: a new MCP client asks to connect (sent to one window). */
    clientApprovalRequest: 'mcp:clientApprovalRequest',
    /** Desktop: an approval is no longer pending. */
    clientApprovalClosed: 'mcp:clientApprovalClosed'
  },
  shell: {
    /** Printed values and notices of a running shell; sent only to the session's owner. */
    output: 'shell:output'
  },
  jobs: {
    /** A job started, progressed (at most every 250 ms) or finished. */
    changed: 'jobs:changed',
    /** A finished job was dismissed or dropped from the list. */
    removed: 'jobs:removed'
  },
  gridfs: {
    /** Progress of a desktop download or upload; sent only to the window that started it. */
    transfer: 'gridfs:transfer'
  },
  updates: {
    /** Desktop: the update check state changed (every window). */
    changed: 'updates:changed'
  }
} as const

export interface InvokeContract {
  [IPC.app.getInfo]: { request: void; response: AppInfo }
  [IPC.settings.get]: { request: void; response: Settings }
  /** Merges the patch into the current settings; returns the merged, validated result. */
  [IPC.settings.set]: { request: SettingsPatch; response: Settings }

  /** Every entry, newest first. */
  [IPC.history.list]: { request: void; response: HistoryEntry[] }
  [IPC.history.add]: { request: NewHistoryEntry; response: HistoryEntry }
  [IPC.history.update]: { request: UpdateHistoryEntryRequest; response: HistoryEntry }
  [IPC.history.remove]: { request: RemoveHistoryEntriesRequest; response: void }
  [IPC.history.clear]: { request: void; response: void }
  [IPC.history.import]: { request: ImportHistoryRequest; response: ImportHistoryResponse }
  [IPC.library.get]: { request: void; response: Library }
  [IPC.library.save]: { request: SaveQueryRequest; response: SavedQuery }
  [IPC.library.savePipeline]: { request: SavePipelineRequest; response: SavedPipeline }
  [IPC.library.saveScript]: { request: SaveScriptRequest; response: SavedScript }
  [IPC.library.delete]: { request: DeleteSavedQueryRequest; response: void }
  [IPC.library.setDefault]: { request: SetDefaultQueryRequest; response: void }

  /** Native open-file dialog; returns the chosen path or null. */
  [IPC.dialog.openFile]: { request: OpenFileRequest; response: string | null }
  /** Native save dialog; returns the chosen path or null. */
  [IPC.dialog.saveFile]: { request: SaveFileRequest; response: string | null }
  /** Native folder picker; returns the chosen folder or null. */
  [IPC.dialog.openDirectory]: { request: void; response: string | null }

  [IPC.connections.list]: { request: void; response: SavedConnection[] }
  /** Creates (unknown id) or updates a connection. */
  [IPC.connections.save]: { request: SaveConnectionRequest; response: SavedConnection }
  [IPC.connections.delete]: { request: ConnectionIdRequest; response: void }
  /** Copies config and secrets under a new id and name. */
  [IPC.connections.duplicate]: { request: ConnectionIdRequest; response: SavedConnection }
  [IPC.connections.test]: { request: TestConnectionRequest; response: ConnectionTestResult }
  [IPC.connections.connect]: { request: ConnectionIdRequest; response: ConnectionStatus }
  [IPC.connections.disconnect]: { request: ConnectionIdRequest; response: void }
  [IPC.connections.reconnect]: { request: ConnectionIdRequest; response: ConnectionStatus }
  [IPC.connections.statuses]: { request: void; response: ConnectionStatus[] }

  [IPC.sshHostKeys.list]: { request: void; response: TrustedHostKey[] }
  [IPC.sshHostKeys.trust]: { request: TrustHostKeyRequest; response: TrustedHostKey }
  /** Resolves whether a key was removed. */
  [IPC.sshHostKeys.remove]: { request: RemoveHostKeyRequest; response: boolean }

  [IPC.connectionTransfer.openImportFile]: {
    request: ImportOpenFileRequest
    response: ImportPreview | null
  }
  /** Parses the text; secrets found stay in main until `apply`. */
  [IPC.connectionTransfer.preview]: {
    request: ConnectionImportPreviewRequest
    response: ImportPreview
  }
  /** Saves the chosen items; the preview is used once. */
  [IPC.connectionTransfer.apply]: { request: ImportApplyRequest; response: ImportApplyResponse }
  [IPC.connectionTransfer.export]: {
    request: ExportConnectionsRequest
    response: ExportConnectionsResponse
  }

  [IPC.explorer.listDatabases]: { request: ConnectionIdRequest; response: DatabaseInfo[] }
  [IPC.explorer.databaseContents]: { request: DatabaseRef; response: DatabaseContents }
  [IPC.explorer.listIndexes]: { request: CollectionRef; response: IndexInfo[] }
  /** From collection metadata (fast, no scan); null for views and missing collections. */
  [IPC.explorer.estimatedCount]: { request: CollectionRef; response: number | null }
  /** `$sample` of the collection: field paths, BSON type names and counts, never values. */
  [IPC.schema.sample]: { request: SchemaSampleRequest; response: SchemaSample }
  /** `$sample` (after the optional filter) summarised per field path; cancellable. */
  [IPC.schema.analyze]: { request: SchemaAnalysisRequest; response: SchemaAnalysis }
  [IPC.schema.analysisProgress]: {
    request: SchemaOperationRequest
    response: SchemaAnalysisProgress | null
  }
  /** Stops a running analysis; resolves even if it already finished. */
  [IPC.schema.cancelAnalysis]: { request: SchemaOperationRequest; response: void }
  /** `dbStats` and `$collStats` of every collection (metadata only, no scans). */
  [IPC.stats.database]: { request: DatabaseRef; response: DatabaseStats }
  /** `$collStats`, `listCollections` options and `listIndexes` of one collection. */
  [IPC.stats.collection]: { request: CollectionRef; response: CollectionStats }

  [IPC.windows.current]: { request: void; response: { windowId: number } }
  [IPC.windows.open]: { request: OpenWindowRequest; response: void }
  [IPC.windows.tabMoved]: { request: TabMovedRequest; response: void }
  [IPC.windows.setTitleBarColors]: { request: TitleBarColorsRequest; response: void }
  [IPC.session.load]: { request: void; response: WindowSession | null }
  [IPC.session.save]: { request: WindowSession; response: void }
  [IPC.session.recentTabs]: { request: RecentTabsRequest; response: RecentConnectionTabs | null }
  /**
   * Appends the tabs not already present (same tab id), keeps the newest 50, sets `closedAt`
   * to now and the active tab to the given one (the previous one if null).
   */
  [IPC.session.addRecentTabs]: { request: AddRecentTabsRequest; response: void }
  [IPC.session.clearRecentTabs]: { request: RecentTabsRequest; response: void }

  [IPC.admin.listUsers]: { request: void; response: KnownUser[] }
  [IPC.admin.addUser]: { request: AddUserRequest; response: KnownUser }
  /** Removes a never-signed-in or former user and all their assignments. */
  [IPC.admin.removeUser]: { request: RemoveUserRequest; response: void }
  [IPC.admin.listAssignments]: { request: void; response: Assignment[] }
  [IPC.admin.setAssignment]: { request: SetAssignmentRequest; response: void }
  [IPC.admin.setShellGrant]: { request: SetShellGrantRequest; response: void }
  /** Managed groups plus the groups seen only in sign-in claims (`managed: false`). */
  [IPC.admin.listGroups]: { request: void; response: AdminGroup[] }
  [IPC.admin.unreadableSecrets]: { request: void; response: UnreadableSecrets[] }
  [IPC.admin.saveGroup]: { request: SaveGroupRequest; response: AdminGroup }
  /** Removes the group, its assignments and its local memberships. */
  [IPC.admin.deleteGroup]: { request: DeleteGroupRequest; response: void }
  [IPC.admin.setGroupMembers]: { request: SetGroupMembersRequest; response: AdminGroup }
  [IPC.admin.linkProviderName]: { request: LinkProviderNameRequest; response: AdminGroup }
  [IPC.admin.uploadFile]: { request: UploadFileRequest; response: UploadFileResponse }
  /** A local account with a temporary password, also added as a known user. */
  [IPC.admin.createLocalUser]: {
    request: CreateLocalUserRequest
    response: CreateLocalUserResponse
  }
  /** A new temporary password (the authenticator stays); the user's sessions end. */
  [IPC.admin.resetLocalPassword]: {
    request: LocalUserRequest
    response: ResetLocalPasswordResponse
  }
  /** Deletes the authenticator and recovery codes; the user's sessions end. */
  [IPC.admin.resetLocalTotp]: { request: LocalUserRequest; response: void }
  /** A disabled user cannot sign in; their sessions end at once. */
  [IPC.admin.setLocalUserDisabled]: { request: SetLocalUserDisabledRequest; response: void }

  [IPC.query.find]: { request: FindRequest; response: FindResponse }
  [IPC.query.findNext]: { request: NextGroupRequest; response: FindResponse }
  [IPC.query.count]: { request: CountRequest; response: CountResponse }
  [IPC.query.explain]: { request: ExplainRequest; response: ExplainResponse }
  /** Stops a running find/count/explain; resolves even if it already finished. */
  [IPC.query.cancel]: { request: CancelRequest; response: void }

  [IPC.documents.insert]: { request: InsertDocumentsRequest; response: InsertDocumentsResponse }
  /** Guarded replacements; per-document outcomes, never all-or-nothing. */
  [IPC.documents.replace]: { request: ReplaceDocumentsRequest; response: ReplaceDocumentsResponse }
  /** Deletes by `_id`; requires `confirmName` on connections with typed confirmation. */
  [IPC.documents.delete]: { request: DeleteDocumentsRequest; response: DeleteDocumentsResponse }
  /** One batch of pasted documents; `confirmName` needed for `replace` on protected connections. */
  [IPC.documents.paste]: { request: PasteDocumentsRequest; response: PasteDocumentsResponse }

  /** One page of a pipeline's result; refuses $out / $merge. */
  [IPC.aggregation.aggregate]: { request: AggregateRequest; response: AggregateResponse }
  [IPC.aggregation.aggregateNext]: { request: NextGroupRequest; response: AggregateResponse }
  /** First N documents leaving the given stages (per-stage preview); refuses $out / $merge. */
  [IPC.aggregation.preview]: { request: StagePreviewRequest; response: StagePreviewResponse }
  [IPC.aggregation.count]: { request: AggregateCountRequest; response: AggregateCountResponse }
  [IPC.aggregation.explain]: {
    request: AggregateExplainRequest
    response: AggregateExplainResponse
  }
  /** Runs a pipeline ending with $out / $merge; `confirmName` on typed-confirmation connections. */
  [IPC.aggregation.write]: { request: AggregateWriteRequest; response: AggregateWriteResponse }
  /** Stops a running aggregation operation; resolves even if it already finished. */
  [IPC.aggregation.cancel]: { request: AggregationCancelRequest; response: void }
  /** Documents of a chart (projection, sort, limit); refuses $out / $merge. */
  [IPC.charts.read]: { request: ChartReadRequest; response: ChartReadResponse }
  /** Stops a running chart read; resolves even if it already finished. */
  [IPC.charts.cancel]: { request: ChartCancelRequest; response: void }

  /** Count and before/after samples of a bulk change; never writes. */
  [IPC.bulk.preview]: { request: BulkPreviewRequest; response: BulkPreviewResponse }
  /** updateMany by filter; requires `confirmName` on connections with typed confirmation. */
  [IPC.bulk.update]: { request: BulkUpdateRequest; response: BulkUpdateResponse }
  /** deleteMany by filter; requires `confirmName` on connections with typed confirmation. */
  [IPC.bulk.delete]: { request: BulkDeleteRequest; response: BulkDeleteResponse }
  /** Stops a running bulk preview or change; resolves even if it already finished. */
  [IPC.bulk.cancel]: { request: BulkCancelRequest; response: void }
  /** countDocuments of the filter; cancellable with `bulk:cancel`. */
  [IPC.bulk.count]: { request: BulkCountRequest; response: BulkCountResponse }
  /** Progress of a running batched update/delete of the caller; null when none runs. */
  [IPC.bulk.progress]: { request: BulkProgressRequest; response: BulkProgress | null }
  /** Writes the matching documents to a file (desktop) or a download (server mode). */
  [IPC.bulk.backup]: { request: BulkBackupRequest; response: BulkBackupResponse }

  [IPC.databaseAdmin.createCollection]: { request: CreateCollectionRequest; response: void }
  /** Requires `confirmName` on connections with typed confirmation. */
  [IPC.databaseAdmin.dropDatabase]: { request: DropDatabaseRequest; response: void }
  /** Requires `confirmName` on connections with typed confirmation. */
  [IPC.databaseAdmin.dropCollection]: { request: DropCollectionRequest; response: void }
  /** With `dropTarget`, requires `confirmName` (the target) on typed-confirmation connections. */
  [IPC.databaseAdmin.renameCollection]: { request: RenameCollectionRequest; response: void }
  [IPC.databaseAdmin.collectionOptions]: { request: CollectionRef; response: CollectionOptionsInfo }
  [IPC.databaseAdmin.setValidation]: { request: SetValidationRequest; response: void }

  /** Indexes with options, size and usage; empty for views and missing collections. */
  [IPC.indexes.list]: { request: CollectionRef; response: ListIndexDetailsResponse }
  [IPC.indexes.create]: { request: CreateIndexRequest; response: CreateIndexResponse }
  /** Requires `confirmName` on connections with typed confirmation. */
  [IPC.indexes.drop]: { request: DropIndexRequest; response: void }
  [IPC.indexes.setHidden]: { request: SetIndexHiddenRequest; response: void }
  /** Requires `confirmName` on connections with typed confirmation. */
  [IPC.indexes.cancelBuild]: { request: CancelIndexBuildRequest; response: void }

  /** Users of one database, or of all databases (`database: null`). */
  [IPC.users.list]: { request: UsersScope; response: ListUsersResponse }
  [IPC.users.get]: { request: UserRef; response: UserDetails }
  /** The password is sent to the server only: never stored, logged or returned. */
  [IPC.users.create]: { request: CreateUserRequest; response: void }
  [IPC.users.update]: { request: UpdateUserRequest; response: void }
  [IPC.users.grantRoles]: { request: UserRolesRequest; response: void }
  /** Requires `confirmName` (the user name) on connections with typed confirmation. */
  [IPC.users.revokeRoles]: { request: UserRolesRequest; response: void }
  /** Requires `confirmName` (the user name) on connections with typed confirmation. */
  [IPC.users.drop]: { request: DropUserRequest; response: void }
  [IPC.users.listRoles]: { request: ListRolesRequest; response: ListRolesResponse }
  [IPC.users.getRole]: { request: RoleNameRef; response: RoleDetails }
  [IPC.users.createRole]: { request: SaveRoleRequest; response: void }
  [IPC.users.updateRole]: { request: SaveRoleRequest; response: void }
  /** Requires `confirmName` (the role name) on connections with typed confirmation. */
  [IPC.users.dropRole]: { request: DropRoleRequest; response: void }

  [IPC.mcp.status]: { request: void; response: McpStatus }
  /** The caller's own personal access tokens. */
  [IPC.mcp.listTokens]: { request: void; response: McpTokenInfo[] }
  /** Creates a token; the value is in the response only. */
  [IPC.mcp.createToken]: { request: CreateMcpTokenRequest; response: CreateMcpTokenResponse }
  [IPC.mcp.revokeToken]: { request: McpIdRequest; response: void }
  /** The caller's own OAuth grants (connected clients). */
  [IPC.mcp.listGrants]: { request: void; response: McpGrantInfo[] }
  [IPC.mcp.revokeGrant]: { request: McpIdRequest; response: void }
  [IPC.mcp.answerConfirmation]: { request: McpConfirmAnswer; response: void }
  [IPC.mcp.setEnabled]: { request: SetMcpEnabledRequest; response: McpStatus }
  [IPC.mcp.setConnectionSettings]: {
    request: SetMcpConnectionSettingsRequest
    response: SavedConnection
  }
  [IPC.mcp.connectionDatabases]: { request: ConnectionIdRequest; response: string[] }
  [IPC.mcp.listAllCredentials]: { request: void; response: McpCredentialsOverview }
  [IPC.mcp.adminRevoke]: { request: McpAdminRevokeRequest; response: void }
  [IPC.mcp.listActivity]: { request: McpActivityQuery; response: McpActivityEntry[] }
  [IPC.mcp.desktopStatus]: { request: void; response: McpDesktopStatus }
  [IPC.mcp.desktopUpdate]: { request: McpDesktopUpdate; response: McpDesktopStatus }
  [IPC.mcp.revealToken]: { request: void; response: string }
  [IPC.mcp.rotateToken]: { request: void; response: McpDesktopStatus }
  [IPC.mcp.revokeClient]: { request: McpClientNameRequest; response: McpDesktopStatus }
  [IPC.mcp.answerClientApproval]: { request: McpClientApprovalAnswer; response: void }
  [IPC.mcp.pendingPrompts]: { request: void; response: McpPendingPrompts }

  /** Starts a shell worker on an open connection. */
  [IPC.shell.start]: { request: ShellStartRequest; response: ShellStartResponse }
  /** Runs code; printed values arrive meanwhile as `shell:output` events. */
  [IPC.shell.evaluate]: { request: ShellEvaluateRequest; response: ShellEvaluateResponse }
  [IPC.shell.complete]: { request: ShellCompleteRequest; response: ShellCompletion[] }
  [IPC.shell.setLocked]: { request: ShellSetLockedRequest; response: ShellSetLockedResponse }
  [IPC.shell.interrupt]: { request: ShellSessionRequest; response: void }
  [IPC.shell.restart]: { request: ShellSessionRequest; response: void }
  /** Ends the session; resolves even if it is already gone. */
  [IPC.shell.close]: { request: ShellSessionRequest; response: void }

  [IPC.serverStatus.overview]: { request: ConnectionIdRequest; response: ServerStatusSnapshot }
  [IPC.serverStatus.raw]: { request: ConnectionIdRequest; response: EjsonPayload }
  [IPC.serverStatus.currentOp]: { request: CurrentOpRequest; response: CurrentOpResponse }
  /** Requires `confirmName` (the op id) on connections with typed confirmation. */
  [IPC.serverStatus.killOp]: { request: KillOpRequest; response: void }
  [IPC.profiler.status]: { request: DatabaseRef; response: ProfilerStatus }
  /** Requires `confirmName` (the database) on connections with typed confirmation. */
  [IPC.profiler.setLevel]: { request: SetProfilingLevelRequest; response: ProfilerStatus }
  /** Empty when `system.profile` does not exist. */
  [IPC.profiler.slowQueries]: { request: SlowQueriesRequest; response: SlowQueriesResponse }
  /** Starts an export job; progress arrives as `jobs:changed` events. */
  [IPC.importExport.export]: { request: ExportRequest; response: StartJobResponse }
  /** Starts an import job; `confirmName` needed for `dropInsert` on protected connections. */
  [IPC.importExport.import]: { request: ImportRequest; response: StartJobResponse }
  /** The first documents of an export in the chosen format. */
  [IPC.importExport.previewExport]: {
    request: ExportPreviewRequest
    response: ExportPreviewResponse
  }
  /** The first documents of a file as they would be imported. */
  [IPC.importExport.previewImport]: {
    request: ImportPreviewRequest
    response: ImportPreviewResponse
  }
  /** The caller's jobs, newest first. */
  [IPC.jobs.list]: { request: void; response: JobInfo[] }
  /** Cancels a running job; resolves even if it already finished. */
  [IPC.jobs.cancel]: { request: JobIdRequest; response: void }
  [IPC.jobs.dismiss]: { request: JobIdRequest; response: void }
  [IPC.gridfs.list]: { request: GridFsListRequest; response: GridFsListResponse }
  [IPC.gridfs.count]: { request: GridFsCountRequest; response: GridFsCountResponse }
  [IPC.gridfs.stats]: { request: BucketRef; response: GridFsStats | null }
  [IPC.gridfs.previewText]: { request: GridFsFileRequest; response: GridFsTextPreview }
  [IPC.gridfs.createLink]: { request: GridFsLinkRequest; response: GridFsLinkResponse }
  /** Requires `confirmName` (the bucket) on connections with typed confirmation. */
  [IPC.gridfs.delete]: { request: GridFsDeleteRequest; response: GridFsDeleteResponse }
  [IPC.gridfs.rename]: { request: GridFsRenameRequest; response: void }
  [IPC.gridfs.download]: { request: GridFsDownloadRequest; response: GridFsTransferResult }
  [IPC.gridfs.upload]: { request: GridFsUploadRequest; response: GridFsTransferResult }
  /** Resolves even when the transfer already ended. */
  [IPC.gridfs.cancelTransfer]: { request: GridFsTransferRequest; response: void }
  [IPC.gridfs.createUploadLink]: {
    request: GridFsUploadLinkRequest
    response: GridFsUploadLinkResponse
  }
  [IPC.updates.status]: { request: void; response: UpdateStatus }
  [IPC.updates.check]: { request: void; response: UpdateStatus }
  [IPC.updates.skip]: { request: UpdateSkipRequest; response: UpdateStatus }
}

export interface EventContract {
  /** Broadcast to every window after the settings change. */
  [IPC_EVENTS.settings.changed]: Settings
  [IPC_EVENTS.history.changed]: HistoryChange
  [IPC_EVENTS.library.changed]: Library
  [IPC_EVENTS.connections.changed]: SavedConnection[]
  [IPC_EVENTS.connections.status]: ConnectionStatus
  [IPC_EVENTS.tabs.removed]: TabRemovedEvent
  [IPC_EVENTS.access.changed]: null
  [IPC_EVENTS.app.openSettings]: null
  [IPC_EVENTS.mcp.confirmRequest]: McpConfirmRequest
  [IPC_EVENTS.mcp.confirmClosed]: McpConfirmClosed
  [IPC_EVENTS.mcp.changed]: null
  [IPC_EVENTS.mcp.desktopChanged]: McpDesktopStatus
  [IPC_EVENTS.mcp.clientApprovalRequest]: McpClientApprovalRequest
  [IPC_EVENTS.mcp.clientApprovalClosed]: McpConfirmClosed
  /** Sent only to the window (server mode: the browser tab) that owns the session. */
  [IPC_EVENTS.shell.output]: ShellOutputEvent
  /** Sent to the job's owner (desktop: every window). */
  [IPC_EVENTS.jobs.changed]: JobInfo
  [IPC_EVENTS.jobs.removed]: JobRemovedEvent
  /** Sent only to the window that started the transfer. */
  [IPC_EVENTS.gridfs.transfer]: GridFsTransferProgress
  [IPC_EVENTS.updates.changed]: UpdateStatus
}

export type InvokeChannel = keyof InvokeContract
export type InvokeRequest<C extends InvokeChannel> = InvokeContract[C]['request']
export type InvokeResponse<C extends InvokeChannel> = InvokeContract[C]['response']

export type EventChannel = keyof EventContract
export type EventPayload<E extends EventChannel> = EventContract[E]

/** Removes a listener registered with an `on…` method. */
export type Unsubscribe = () => void

/** The API exposed by the preload as `window.api`. */
export interface MongroveApi {
  app: {
    getInfo(): Promise<AppInfo>
    onOpenSettings(callback: () => void): Unsubscribe
  }
  settings: {
    get(): Promise<Settings>
    set(patch: SettingsPatch): Promise<Settings>
    onChanged(callback: (settings: Settings) => void): Unsubscribe
  }
  history: {
    list(): Promise<HistoryEntry[]>
    add(entry: NewHistoryEntry): Promise<HistoryEntry>
    update(request: UpdateHistoryEntryRequest): Promise<HistoryEntry>
    remove(ids: string[]): Promise<void>
    clear(): Promise<void>
    import(request: ImportHistoryRequest): Promise<ImportHistoryResponse>
    onChanged(callback: (change: HistoryChange) => void): Unsubscribe
  }
  library: {
    get(): Promise<Library>
    save(request: SaveQueryRequest): Promise<SavedQuery>
    savePipeline(request: SavePipelineRequest): Promise<SavedPipeline>
    saveScript(request: SaveScriptRequest): Promise<SavedScript>
    delete(id: string): Promise<void>
    setDefault(request: SetDefaultQueryRequest): Promise<void>
    onChanged(callback: (library: Library) => void): Unsubscribe
  }
  dialog: {
    openFile(request: OpenFileRequest): Promise<string | null>
    /** Desktop only (server mode resolves null). */
    saveFile(request: SaveFileRequest): Promise<string | null>
    /** Desktop only (server mode resolves null). */
    openDirectory(): Promise<string | null>
  }
  connections: {
    list(): Promise<SavedConnection[]>
    save(request: SaveConnectionRequest): Promise<SavedConnection>
    delete(connectionId: string): Promise<void>
    duplicate(connectionId: string): Promise<SavedConnection>
    test(request: TestConnectionRequest): Promise<ConnectionTestResult>
    connect(connectionId: string): Promise<ConnectionStatus>
    disconnect(connectionId: string): Promise<void>
    reconnect(connectionId: string): Promise<ConnectionStatus>
    statuses(): Promise<ConnectionStatus[]>
    onChanged(callback: (connections: SavedConnection[]) => void): Unsubscribe
    onStatus(callback: (status: ConnectionStatus) => void): Unsubscribe
  }
  /** Trusting and removing keys: server mode, global admins only. */
  sshHostKeys: {
    list(): Promise<TrustedHostKey[]>
    trust(request: TrustHostKeyRequest): Promise<TrustedHostKey>
    remove(request: RemoveHostKeyRequest): Promise<boolean>
  }
  /** Users who can manage connections only (server mode: global admins). */
  connectionTransfer: {
    openImportFile(request: ImportOpenFileRequest): Promise<ImportPreview | null>
    preview(request: ConnectionImportPreviewRequest): Promise<ImportPreview>
    apply(request: ImportApplyRequest): Promise<ImportApplyResponse>
    export(request: ExportConnectionsRequest): Promise<ExportConnectionsResponse>
  }
  explorer: {
    listDatabases(connectionId: string): Promise<DatabaseInfo[]>
    databaseContents(ref: DatabaseRef): Promise<DatabaseContents>
    listIndexes(ref: CollectionRef): Promise<IndexInfo[]>
    estimatedCount(ref: CollectionRef): Promise<number | null>
  }
  schema: {
    sample(request: SchemaSampleRequest): Promise<SchemaSample>
    analyze(request: SchemaAnalysisRequest): Promise<SchemaAnalysis>
    analysisProgress(operationId: string): Promise<SchemaAnalysisProgress | null>
    cancelAnalysis(operationId: string): Promise<void>
  }
  stats: {
    database(ref: DatabaseRef): Promise<DatabaseStats>
    collection(ref: CollectionRef): Promise<CollectionStats>
  }
  windows: {
    current(): Promise<{ windowId: number }>
    open(request: OpenWindowRequest): Promise<void>
    tabMoved(request: TabMovedRequest): Promise<void>
    /** Desktop only (a no-op in server mode): keeps the caption buttons in the theme. */
    setTitleBarColors(request: TitleBarColorsRequest): Promise<void>
    onTabRemoved(callback: (event: TabRemovedEvent) => void): Unsubscribe
  }
  session: {
    load(): Promise<WindowSession | null>
    save(session: WindowSession): Promise<void>
    recentTabs(connectionId: string): Promise<RecentConnectionTabs | null>
    addRecentTabs(request: AddRecentTabsRequest): Promise<void>
    clearRecentTabs(connectionId: string): Promise<void>
  }
  /** Server mode only; every call fails with `errors:auth.forbidden` for non-admins. */
  admin: {
    listUsers(): Promise<KnownUser[]>
    addUser(request: AddUserRequest): Promise<KnownUser>
    removeUser(sub: string): Promise<void>
    listAssignments(): Promise<Assignment[]>
    setAssignment(request: SetAssignmentRequest): Promise<void>
    /** Grants or revokes SmartShell to a user or a group (features/smartshell.md). */
    setShellGrant(request: SetShellGrantRequest): Promise<void>
    listGroups(): Promise<AdminGroup[]>
    unreadableSecrets(): Promise<UnreadableSecrets[]>
    saveGroup(request: SaveGroupRequest): Promise<AdminGroup>
    deleteGroup(id: string): Promise<void>
    setGroupMembers(request: SetGroupMembersRequest): Promise<AdminGroup>
    linkProviderName(request: LinkProviderNameRequest): Promise<AdminGroup>
    uploadFile(request: UploadFileRequest): Promise<UploadFileResponse>
    /** Local accounts (`MONGROVE_AUTH=local` only). */
    createLocalUser(request: CreateLocalUserRequest): Promise<CreateLocalUserResponse>
    resetLocalPassword(sub: string): Promise<ResetLocalPasswordResponse>
    resetLocalTotp(sub: string): Promise<void>
    setLocalUserDisabled(request: SetLocalUserDisabledRequest): Promise<void>
    onAccessChanged(callback: () => void): Unsubscribe
  }
  query: {
    find(request: FindRequest): Promise<FindResponse>
    findNext(request: NextGroupRequest): Promise<FindResponse>
    count(request: CountRequest): Promise<CountResponse>
    explain(request: ExplainRequest): Promise<ExplainResponse>
    cancel(operationId: string): Promise<void>
  }
  documents: {
    insert(request: InsertDocumentsRequest): Promise<InsertDocumentsResponse>
    replace(request: ReplaceDocumentsRequest): Promise<ReplaceDocumentsResponse>
    delete(request: DeleteDocumentsRequest): Promise<DeleteDocumentsResponse>
    paste(request: PasteDocumentsRequest): Promise<PasteDocumentsResponse>
  }
  aggregation: {
    aggregate(request: AggregateRequest): Promise<AggregateResponse>
    aggregateNext(request: NextGroupRequest): Promise<AggregateResponse>
    preview(request: StagePreviewRequest): Promise<StagePreviewResponse>
    count(request: AggregateCountRequest): Promise<AggregateCountResponse>
    explain(request: AggregateExplainRequest): Promise<AggregateExplainResponse>
    write(request: AggregateWriteRequest): Promise<AggregateWriteResponse>
    cancel(operationId: string): Promise<void>
  }
  charts: {
    read(request: ChartReadRequest): Promise<ChartReadResponse>
    cancel(operationId: string): Promise<void>
  }
  bulk: {
    preview(request: BulkPreviewRequest): Promise<BulkPreviewResponse>
    update(request: BulkUpdateRequest): Promise<BulkUpdateResponse>
    delete(request: BulkDeleteRequest): Promise<BulkDeleteResponse>
    cancel(operationId: string): Promise<void>
    count(request: BulkCountRequest): Promise<BulkCountResponse>
    progress(operationId: string): Promise<BulkProgress | null>
    backup(request: BulkBackupRequest): Promise<BulkBackupResponse>
  }
  databaseAdmin: {
    createCollection(request: CreateCollectionRequest): Promise<void>
    dropDatabase(request: DropDatabaseRequest): Promise<void>
    dropCollection(request: DropCollectionRequest): Promise<void>
    renameCollection(request: RenameCollectionRequest): Promise<void>
    collectionOptions(ref: CollectionRef): Promise<CollectionOptionsInfo>
    setValidation(request: SetValidationRequest): Promise<void>
  }
  indexes: {
    list(ref: CollectionRef): Promise<ListIndexDetailsResponse>
    create(request: CreateIndexRequest): Promise<CreateIndexResponse>
    drop(request: DropIndexRequest): Promise<void>
    setHidden(request: SetIndexHiddenRequest): Promise<void>
    cancelBuild(request: CancelIndexBuildRequest): Promise<void>
  }
  /** MongoDB users and roles. Passwords go to main only in `create` / `update`. */
  users: {
    list(scope: UsersScope): Promise<ListUsersResponse>
    get(ref: UserRef): Promise<UserDetails>
    create(request: CreateUserRequest): Promise<void>
    update(request: UpdateUserRequest): Promise<void>
    grantRoles(request: UserRolesRequest): Promise<void>
    revokeRoles(request: UserRolesRequest): Promise<void>
    drop(request: DropUserRequest): Promise<void>
    listRoles(request: ListRolesRequest): Promise<ListRolesResponse>
    getRole(ref: RoleNameRef): Promise<RoleDetails>
    createRole(request: SaveRoleRequest): Promise<void>
    updateRole(request: SaveRoleRequest): Promise<void>
    dropRole(request: DropRoleRequest): Promise<void>
  }
  /**
   * Tokens, grants, the switch and the activity log are server mode only; `desktop*`,
   * `revealToken`, `rotateToken`, `revokeClient`, approvals and `pendingPrompts` are desktop
   * only. Confirmations and connection settings work in both.
   */
  mcp: {
    status(): Promise<McpStatus>
    listTokens(): Promise<McpTokenInfo[]>
    createToken(request: CreateMcpTokenRequest): Promise<CreateMcpTokenResponse>
    revokeToken(id: string): Promise<void>
    listGrants(): Promise<McpGrantInfo[]>
    revokeGrant(id: string): Promise<void>
    answerConfirmation(answer: McpConfirmAnswer): Promise<void>
    setEnabled(enabled: boolean): Promise<McpStatus>
    setConnectionSettings(request: SetMcpConnectionSettingsRequest): Promise<SavedConnection>
    connectionDatabases(connectionId: string): Promise<string[]>
    listAllCredentials(): Promise<McpCredentialsOverview>
    adminRevoke(request: McpAdminRevokeRequest): Promise<void>
    listActivity(query: McpActivityQuery): Promise<McpActivityEntry[]>
    onConfirmRequest(callback: (request: McpConfirmRequest) => void): Unsubscribe
    onConfirmClosed(callback: (event: McpConfirmClosed) => void): Unsubscribe
    onChanged(callback: () => void): Unsubscribe
    desktopStatus(): Promise<McpDesktopStatus>
    desktopUpdate(update: McpDesktopUpdate): Promise<McpDesktopStatus>
    revealToken(): Promise<string>
    rotateToken(): Promise<McpDesktopStatus>
    revokeClient(name: string): Promise<McpDesktopStatus>
    answerClientApproval(answer: McpClientApprovalAnswer): Promise<void>
    pendingPrompts(): Promise<McpPendingPrompts>
    onDesktopChanged(callback: (status: McpDesktopStatus) => void): Unsubscribe
    onClientApprovalRequest(callback: (request: McpClientApprovalRequest) => void): Unsubscribe
    onClientApprovalClosed(callback: (event: McpConfirmClosed) => void): Unsubscribe
  }
  /** SmartShell. Values cross as canonical EJSON (`ShellValue.ejson`); decode with `fromIpc`. */
  shell: {
    start(request: ShellStartRequest): Promise<ShellStartResponse>
    evaluate(request: ShellEvaluateRequest): Promise<ShellEvaluateResponse>
    complete(request: ShellCompleteRequest): Promise<ShellCompletion[]>
    setLocked(request: ShellSetLockedRequest): Promise<ShellSetLockedResponse>
    interrupt(sessionId: string): Promise<void>
    restart(sessionId: string): Promise<void>
    close(sessionId: string): Promise<void>
    onOutput(callback: (event: ShellOutputEvent) => void): Unsubscribe
  }
  serverStatus: {
    overview(connectionId: string): Promise<ServerStatusSnapshot>
    /** Canonical EJSON: decode with `fromIpc`. */
    raw(connectionId: string): Promise<EjsonPayload>
    currentOp(request: CurrentOpRequest): Promise<CurrentOpResponse>
    killOp(request: KillOpRequest): Promise<void>
  }
  profiler: {
    status(ref: DatabaseRef): Promise<ProfilerStatus>
    setLevel(request: SetProfilingLevelRequest): Promise<ProfilerStatus>
    slowQueries(request: SlowQueriesRequest): Promise<SlowQueriesResponse>
  }
  /**
   * Import / export (features/import-export.md). Server mode: files are uploaded with
   * `POST /api/transfers/upload` first (`FileRef` kind `upload`) and exports are downloaded
   * from the job result (`JobResult.download`).
   */
  importExport: {
    exportData(request: ExportRequest): Promise<StartJobResponse>
    importData(request: ImportRequest): Promise<StartJobResponse>
    previewExport(request: ExportPreviewRequest): Promise<ExportPreviewResponse>
    previewImport(request: ImportPreviewRequest): Promise<ImportPreviewResponse>
  }
  jobs: {
    list(): Promise<JobInfo[]>
    cancel(jobId: string): Promise<void>
    dismiss(jobId: string): Promise<void>
    onChanged(callback: (job: JobInfo) => void): Unsubscribe
    onRemoved(callback: (event: JobRemovedEvent) => void): Unsubscribe
  }
  /** GridFS buckets. File ids and documents are canonical EJSON; decode with `fromIpc`. */
  gridfs: {
    list(request: GridFsListRequest): Promise<GridFsListResponse>
    count(request: GridFsCountRequest): Promise<GridFsCountResponse>
    stats(ref: BucketRef): Promise<GridFsStats | null>
    previewText(request: GridFsFileRequest): Promise<GridFsTextPreview>
    createLink(request: GridFsLinkRequest): Promise<GridFsLinkResponse>
    delete(request: GridFsDeleteRequest): Promise<GridFsDeleteResponse>
    rename(request: GridFsRenameRequest): Promise<void>
    /** Desktop only (rejects in server mode). */
    download(request: GridFsDownloadRequest): Promise<GridFsTransferResult>
    /** Desktop only (rejects in server mode). */
    upload(request: GridFsUploadRequest): Promise<GridFsTransferResult>
    cancelTransfer(transferId: string): Promise<void>
    /** Server mode only (rejects in the desktop app). */
    createUploadLink(request: GridFsUploadLinkRequest): Promise<GridFsUploadLinkResponse>
    onTransfer(callback: (progress: GridFsTransferProgress) => void): Unsubscribe
  }
  /** Desktop only (the server denies these channels). Nothing is downloaded or installed. */
  updates: {
    status(): Promise<UpdateStatus>
    check(): Promise<UpdateStatus>
    skip(version: string): Promise<UpdateStatus>
    onChanged(callback: (status: UpdateStatus) => void): Unsubscribe
  }
}
