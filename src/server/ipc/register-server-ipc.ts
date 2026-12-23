import { validateSettingsPatch } from '../../main/ipc/settings'
import {
  createConnectionOps,
  validateConnectionIdRequest,
  validateSaveRequest,
  validateTestRequest
} from '../../main/ipc/connections'
import { validateOpenFileRequest } from '../../main/ipc/dialog-handlers'
import { validateUpdateSkipRequest } from '../../main/ipc/updates'
import { validateSaveFileRequest } from '../../main/ipc/import-export'
import {
  validateExportRequest,
  validateImportApplyRequest,
  validateImportOpenFileRequest,
  validateImportPreviewRequest
} from '../../main/ipc/connection-transfer'
import { ConnectionTransferService } from '../../main/services/connections/connection-transfer'
import {
  validateDeleteDocumentsRequest,
  validateInsertDocumentsRequest,
  validatePasteDocumentsRequest,
  validateReplaceDocumentsRequest
} from '../../main/ipc/documents'
import { registerDatabaseAdminIpc } from '../../main/ipc/database-admin'
import { IpcRequestError, invalidRequest } from '../../main/ipc/errors'
import { validateCollectionRef, validateDatabaseRef } from '../../main/ipc/explorer'
import {
  validateCancelIndexBuildRequest,
  validateCreateIndexRequest,
  validateDropIndexRequest,
  validateSetIndexHiddenRequest
} from '../../main/ipc/indexes'
import { IndexService } from '../../main/services/indexes/index-service'
import { registerServerStatusIpc } from '../../main/ipc/server-status'
import { ProfilerService } from '../../main/services/server-status/profiler-service'
import { ServerStatusService } from '../../main/services/server-status/server-status-service'
import { registerUsersIpc } from '../../main/ipc/users'
import { UsersService } from '../../main/services/users/users-service'
import { noRequest, plainObjectRequest, type InvokeEventLike } from '../../main/ipc/handler'
import {
  validateCancelRequest,
  validateCountRequest,
  validateExplainRequest,
  validateFindRequest,
  validateNextGroupRequest
} from '../../main/ipc/query'
import {
  validateAddRecentTabsRequest,
  validateRecentTabsRequest,
  validateWindowSession
} from '../../main/ipc/session'
import {
  validateOpenWindowRequest,
  validateTabMovedRequest,
  validateTitleBarColorsRequest
} from '../../main/ipc/windows'
import { IPC } from '@shared/ipc-contract'
import {
  ACCESS_LEVELS,
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  MAX_PROVIDER_NAMES_PER_GROUP,
  MAX_PROVIDER_NAME_LENGTH,
  isGroupId,
  type AccessLevel,
  type AddUserRequest,
  type AssignmentSubject,
  type CurrentUser,
  type DeleteGroupRequest,
  type LinkProviderNameRequest,
  type LocalAccountState,
  type RemoveUserRequest,
  type ServerAuthMode,
  type SaveGroupRequest,
  type SetAssignmentRequest,
  type SetGroupMembersRequest,
  type SetShellGrantRequest
} from '@shared/types/auth'
import type { ConnectionConfig, SavedConnection } from '@shared/types/connection'
import { usesOidcBrowser } from '@shared/connections/auth-mechanisms'
import { AUTH_SETUP_ERROR_CODES } from '../../main/services/connections/connection-manager'
import { AUTH_ERROR_CODES } from '@shared/types/ipc'
import type { AppInfo } from '@shared/types/settings'
import type { ConnectionServices } from '../../main/services/connections'
import { DocumentService } from '../../main/services/documents/document-service'
import { BulkService } from '../../main/services/bulk/bulk-service'
import {
  validateBulkBackupRequest,
  validateBulkCancelRequest,
  validateBulkCountRequest,
  validateBulkDeleteRequest,
  validateBulkPreviewRequest,
  validateBulkProgressRequest,
  validateBulkUpdateRequest
} from '../../main/ipc/bulk'
import { AggregationService } from '../../main/services/aggregation/aggregation-service'
import { ChartDataService } from '../../main/services/charts/chart-data-service'
import {
  validateAggregateCountRequest,
  validateAggregateExplainRequest,
  validateAggregateRequest,
  validateAggregateWriteRequest,
  validateAggregationCancelRequest,
  validateStagePreviewRequest
} from '../../main/ipc/aggregation'
import { validateChartCancelRequest, validateChartReadRequest } from '../../main/ipc/charts'
import { DatabaseAdminService } from '../../main/services/database-admin/database-admin-service'
import { ExplorerService } from '../../main/services/explorer/explorer-service'
import { SchemaService } from '../../main/services/schema/schema-service'
import {
  validateSchemaAnalysisRequest,
  validateSchemaOperationRequest,
  validateSchemaSampleRequest
} from '../../main/ipc/schema'
import { SchemaAnalysisService } from '../../main/services/schema/schema-analysis-service'
import { StatsService } from '../../main/services/stats/stats-service'
import type { QueryService } from '../../main/services/query/query-service'
import type { ShellService } from '../../main/services/shell/shell-service'
import { registerShellIpc } from '../../main/ipc/shell'
import { CONNECTION_ERROR_CODES } from '../../main/services/connections/connection-errors'
import { registerSshHostKeysIpc } from '../../main/ipc/ssh-host-keys'
import type { AccessStore } from '../access/access-store'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_SUB_LENGTH } from '../config'
import { connectionViewFor, requireUploadRefs } from '../connections/connection-view'
import type { SharedConnections } from '../connections/shared-connections'
import type { TransferStore } from '../transfers/transfer-store'
import type { UploadStore } from '../uploads/upload-store'
import { validateUploadRequest } from '../uploads/upload-store'
import type { UserData, UserDataRegistry } from '../users/user-data'
import type { SocketHub } from '../ws/socket-hub'
import { requireUser, type ServerRegistrar } from './server-registrar'
import { downloadBackupTarget } from './bulk-backup-target'
import { registerServerHistoryLibraryIpc } from './history-library-ipc'

export interface ServerIpcDeps {
  version: string
  access: AccessStore
  connections: ConnectionServices
  shared: SharedConnections
  uploads: UploadStore
  /** Files offered as downloads (bulk backups). */
  transfers: Pick<TransferStore, 'outputPath' | 'registerDownload'>
  users: UserDataRegistry
  hub: SocketHub
  /** SmartShell sessions, owned per socket (browser tab). */
  shell: ShellService
  /** The QueryService of one session (operations are owned per session). */
  queriesFor: (sessionId: string, sub: string) => Promise<QueryService>
  /** Cancels a user's running operations on a connection, in every session. */
  cancelUserOperations: (sub: string, connectionId: string) => Promise<void>
  /** Cancels everybody's running operations on a connection. */
  cancelConnectionOperations: (connectionId: string) => Promise<void>
  /**
   * `MONGROVE_MAX_TIME_MS`: ceiling of `maxTimeMS` for the per-user services (aggregation,
   * charts, schema analysis, bulk previews). Absent or 0 = none.
   */
  maxTimeMSCeiling?: number
  /** A removed user loses every MCP grant and personal token. */
  revokeUserCredentials: (sub: string) => Promise<void>
  /** `MONGROVE_AUTH`, told to the renderer by `app:getInfo`. */
  authMode?: ServerAuthMode
  /**
   * Several replicas (features/server-replicas.md): remembers which connections a session
   * has open, and reopens them when the session's browser tab reconnects to another replica.
   */
  openConnections?: {
    remember(sessionId: string, connectionId: string, open: boolean): Promise<void>
    /** Reopens (without waiting) what the session had open elsewhere; once per session. */
    resume(sessionId: string, sub: string): Promise<void>
  }
  /** Local accounts (`MONGROVE_AUTH=local` only, features/local-auth.md). */
  localAccounts?: {
    stateOf(sub: string): LocalAccountState | undefined
    /** Deletes the account (if any) and ends the user's sessions. */
    remove(sub: string): Promise<void>
  }
}

/** The connections a user may see, with their access and without credentials. */
export function connectionsFor(
  user: CurrentUser,
  deps: Pick<ServerIpcDeps, 'access' | 'connections'>
): SavedConnection[] {
  const result: SavedConnection[] = []
  for (const config of deps.connections.store.list()) {
    const access = deps.access.accessFor(user.sub, config.id)
    if (access === null) continue
    result.push(connectionViewFor(user, config, deps.connections.secrets.flags(config.id), access))
  }
  return result
}

function requiredString(request: Record<string, unknown>, field: string, max: number): string {
  const value = request[field]
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    throw invalidRequest(`${field} must be a non-empty string of at most ${max} characters`)
  }
  return value
}

function optionalString(
  request: Record<string, unknown>,
  field: string,
  max: number
): string | undefined {
  if (request[field] === undefined || request[field] === null || request[field] === '') {
    return undefined
  }
  return requiredString(request, field, max)
}

export function validateAddUserRequest(raw: unknown): AddUserRequest {
  const request = plainObjectRequest(raw)
  const result: AddUserRequest = { sub: requiredString(request, 'sub', MAX_SUB_LENGTH) }
  const name = optionalString(request, 'name', MAX_NAME_LENGTH)
  const email = optionalString(request, 'email', MAX_EMAIL_LENGTH)
  if (name !== undefined) result.name = name
  if (email !== undefined) result.email = email
  return result
}

export function validateRemoveUserRequest(raw: unknown): RemoveUserRequest {
  return { sub: requiredString(plainObjectRequest(raw), 'sub', MAX_SUB_LENGTH) }
}

/** Maximum members set in one `admin:setGroupMembers` call. */
export const MAX_GROUP_MEMBERS = 10_000

function groupId(request: Record<string, unknown>, field = 'id'): string {
  const value = request[field]
  if (!isGroupId(value)) {
    throw invalidRequest(
      `${field} must be a group id: lowercase letters, digits, "-", "_" and ".", 1 to 64 characters`
    )
  }
  return value
}

function validateSubject(raw: unknown): AssignmentSubject {
  const subject = plainObjectRequest(raw)
  if (subject['kind'] === 'user') {
    return { kind: 'user', sub: requiredString(subject, 'sub', MAX_SUB_LENGTH) }
  }
  if (subject['kind'] === 'group') return { kind: 'group', id: groupId(subject) }
  throw invalidRequest('subject.kind must be "user" or "group"')
}

export function validateSetAssignmentRequest(raw: unknown): SetAssignmentRequest {
  const request = plainObjectRequest(raw)
  const access = request['access'] ?? null
  if (access !== null && !(ACCESS_LEVELS as readonly unknown[]).includes(access)) {
    throw invalidRequest(`access must be one of ${ACCESS_LEVELS.join(', ')} or null`)
  }
  // `{ sub }` (before groups) still means a user subject.
  const subject: AssignmentSubject =
    request['subject'] === undefined && request['sub'] !== undefined
      ? { kind: 'user', sub: requiredString(request, 'sub', MAX_SUB_LENGTH) }
      : validateSubject(request['subject'])
  return {
    subject,
    connectionId: requiredString(request, 'connectionId', 128),
    access: access as AccessLevel | null
  }
}

export function validateSetShellGrantRequest(raw: unknown): SetShellGrantRequest {
  const request = plainObjectRequest(raw)
  const granted = request['granted']
  if (typeof granted !== 'boolean') throw invalidRequest('granted must be a boolean')
  return { subject: validateSubject(request['subject']), granted }
}

export function validateSaveGroupRequest(raw: unknown): SaveGroupRequest {
  const request = plainObjectRequest(raw)
  const result: SaveGroupRequest = {
    id: groupId(request),
    name: requiredString(request, 'name', MAX_GROUP_NAME_LENGTH).trim()
  }
  const description = optionalString(request, 'description', MAX_GROUP_DESCRIPTION_LENGTH)
  if (description !== undefined && description.trim() !== '') {
    result.description = description.trim()
  }
  if (request['providerNames'] !== undefined) {
    const names = request['providerNames']
    if (!Array.isArray(names)) throw invalidRequest('providerNames must be an array of strings')
    const unique = [...new Set((names as unknown[]).map(providerName))]
    if (unique.length > MAX_PROVIDER_NAMES_PER_GROUP) {
      throw invalidRequest(`providerNames has at most ${MAX_PROVIDER_NAMES_PER_GROUP} entries`)
    }
    result.providerNames = unique
  }
  return result
}

/** A provider name or sign-in value: trimmed, 1 to `MAX_PROVIDER_NAME_LENGTH` characters. */
function providerName(value: unknown): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (trimmed === '' || trimmed.length > MAX_PROVIDER_NAME_LENGTH) {
    throw invalidRequest(
      `provider names must be non-empty strings of at most ${MAX_PROVIDER_NAME_LENGTH} characters`
    )
  }
  return trimmed
}

export function validateLinkProviderNameRequest(raw: unknown): LinkProviderNameRequest {
  const request = plainObjectRequest(raw)
  return { value: providerName(request['value']), groupId: groupId(request, 'groupId') }
}

export function validateDeleteGroupRequest(raw: unknown): DeleteGroupRequest {
  return { id: groupId(plainObjectRequest(raw)) }
}

export function validateSetGroupMembersRequest(raw: unknown): SetGroupMembersRequest {
  const request = plainObjectRequest(raw)
  const members = request['members']
  if (!Array.isArray(members) || members.length > MAX_GROUP_MEMBERS) {
    throw invalidRequest(`members must be an array of at most ${MAX_GROUP_MEMBERS} subs`)
  }
  const subs = (members as unknown[]).map((member) => {
    if (typeof member !== 'string' || member === '' || member.length > MAX_SUB_LENGTH) {
      throw invalidRequest(
        `members must be non-empty strings of at most ${MAX_SUB_LENGTH} characters`
      )
    }
    return member
  })
  return { id: groupId(request), members: [...new Set(subs)] }
}

/**
 * Registers every invoke channel for server mode. Requests are validated by the same
 * validators as in Electron; `ServerRegistrar` enforces `CHANNEL_POLICY` before any of these
 * handlers runs, so they only deal with the per-user side (whose settings, which socket…).
 */
/** A per-user service whose running operations can be cancelled. */
interface Cancellable {
  cancelAll(connectionId?: string): Promise<void>
}

/** What `registerServerIpc` gives back to the app: reach into its per-user services. */
export interface ServerIpcHandle {
  /**
   * Cancels the running aggregations, chart reads, schema analyses and bulk changes of the
   * users matching `match` (on one connection, or all), e.g. when their access is revoked or
   * they disconnect.
   */
  cancelWhere(match: (sub: string) => boolean, connectionId?: string): Promise<void>
}

export function registerServerIpc(
  registrar: ServerRegistrar,
  deps: ServerIpcDeps
): ServerIpcHandle {
  const { access, connections, shared, uploads, users, hub } = deps
  const ops = createConnectionOps(connections)

  const userData = (event: InvokeEventLike): Promise<UserData> =>
    users.get(requireUser(event).user.sub)
  const windowOf = (event: InvokeEventLike): number => {
    const context = requireUser(event)
    const windowId = hub.get(context.socketId)?.windowId
    if (windowId === undefined) throw invalidRequest('Unknown window')
    return windowId
  }
  const queries = (event: InvokeEventLike): Promise<QueryService> => {
    const context = requireUser(event)
    return deps.queriesFor(context.sessionId, context.user.sub)
  }
  const explorer = (event: InvokeEventLike): ExplorerService =>
    new ExplorerService(shared.providerFor(requireUser(event).user.sub))
  // Write access is checked by policy; typed confirmation comes from the shared configuration.
  const documents = (event: InvokeEventLike): DocumentService =>
    new DocumentService(shared.providerFor(requireUser(event).user.sub), {
      typedConfirmationRequired: (connectionId) =>
        connections.store.require(connectionId).appearance.typedConfirmation
    })
  const ceiling =
    deps.maxTimeMSCeiling === undefined ? {} : { maxTimeMSCeiling: deps.maxTimeMSCeiling }
  // Every per-user service with running operations, once created: `cancelWhere` reaches them
  // synchronously, so operations are aborted before a revoked client closes under them.
  const cancellable: { sub: string; service: Cancellable }[] = []
  const track = <T extends Cancellable>(sub: string, service: T): T => {
    cancellable.push({ sub, service })
    return service
  }
  // Bulk changes: one service per user, so that `bulk:cancel` only reaches the user's own
  // operations. Write access is checked by policy. Backups become downloads of the user.
  const bulkServices = new Map<string, BulkService>()
  const bulk = (event: InvokeEventLike): BulkService => {
    const sub = requireUser(event).user.sub
    let service = bulkServices.get(sub)
    if (!service) {
      service = new BulkService(shared.providerFor(sub), {
        typedConfirmationRequired: (connectionId) =>
          connections.store.require(connectionId).appearance.typedConfirmation,
        backupTarget: downloadBackupTarget(deps.transfers, sub),
        // Revoked write access stops a batched change before its next batch.
        canWrite: (connectionId) => access.accessFor(sub, connectionId) === 'readwrite',
        ...ceiling
      })
      bulkServices.set(sub, track(sub, service))
    }
    return service
  }
  // Aggregation editor: one service per user, so that `aggregation:cancel` only reaches the
  // user's own operations. Read / write access checked by policy ($out / $merge: write).
  const aggregationServices = new Map<string, Promise<AggregationService>>()
  const aggregation = (event: InvokeEventLike): Promise<AggregationService> => {
    const sub = requireUser(event).user.sub
    let service = aggregationServices.get(sub)
    if (!service) {
      service = users.get(sub).then((data) =>
        track(
          sub,
          new AggregationService(shared.providerFor(sub), {
            defaultMaxTimeMS: () => data.settings.get().query.defaultTimeoutMs,
            typedConfirmationRequired: (connectionId) =>
              connections.store.require(connectionId).appearance.typedConfirmation,
            ...ceiling
          })
        )
      )
      aggregationServices.set(sub, service)
    }
    return service
  }
  // Chart view: one service per user, so that `charts:cancel` only reaches the user's own
  // operations. Read access checked by policy (the service refuses $out / $merge).
  const chartServices = new Map<string, Promise<ChartDataService>>()
  const charts = (event: InvokeEventLike): Promise<ChartDataService> => {
    const sub = requireUser(event).user.sub
    let service = chartServices.get(sub)
    if (!service) {
      service = users.get(sub).then((data) =>
        track(
          sub,
          new ChartDataService(shared.providerFor(sub), {
            defaultMaxTimeMS: () => data.settings.get().query.defaultTimeoutMs,
            ...ceiling
          })
        )
      )
      chartServices.set(sub, service)
    }
    return service
  }
  // Schema analysis: one service per user, so that progress and cancel only reach the user's
  // own analyses. Read access checked by policy.
  const analysisServices = new Map<string, Promise<SchemaAnalysisService>>()
  const schemaAnalysis = (event: InvokeEventLike): Promise<SchemaAnalysisService> => {
    const sub = requireUser(event).user.sub
    let service = analysisServices.get(sub)
    if (!service) {
      service = users.get(sub).then((data) =>
        track(
          sub,
          new SchemaAnalysisService(shared.providerFor(sub), {
            defaultMaxTimeMS: () => data.settings.get().query.defaultTimeoutMs,
            ...ceiling
          })
        )
      )
      analysisServices.set(sub, service)
    }
    return service
  }
  // Indexes: read or write access checked by policy (list is read, the rest write).
  const indexes = (event: InvokeEventLike): IndexService =>
    new IndexService(shared.providerFor(requireUser(event).user.sub), {
      typedConfirmationRequired: (connectionId) =>
        connections.store.require(connectionId).appearance.typedConfirmation
    })

  /**
   * Uploaded files referenced by a configuration must exist, and the OIDC browser sign-in
   * (desktop app only, features/auth-mechanisms.md) is refused.
   */
  const checkUploads = async (config: ConnectionConfig): Promise<void> => {
    if (usesOidcBrowser(config.auth)) {
      throw new IpcRequestError(
        AUTH_SETUP_ERROR_CODES.oidcBrowserUnavailable,
        'OIDC browser sign-in is only available in the desktop app'
      )
    }
    requireUploadRefs(config)
    const refs = [
      config.tls.caFile,
      config.tls.certificateFile,
      config.tls.keyFile,
      config.ssh.privateKeyFile
    ].filter((ref): ref is string => ref !== undefined)
    for (const ref of refs) {
      if (!(await uploads.exists(ref))) throw invalidRequest('Unknown uploaded file')
    }
  }

  // app
  registrar.handle(
    IPC.app.getInfo,
    (_request, event): AppInfo => ({
      mode: 'server',
      // The SmartShell permission is read live (the session copy is refreshed on changes too).
      user: event.user
        ? { ...event.user.user, canUseShell: access.canUseShell(event.user.user.sub) }
        : null,
      ...(deps.authMode ? { authMode: deps.authMode } : {}),
      version: deps.version,
      platform: 'web',
      systemLocale: event.user ? (hub.get(event.user.socketId)?.locale ?? 'en') : 'en'
    }),
    noRequest
  )

  // settings (per user)
  registrar.handle(
    IPC.settings.get,
    async (_request, event) => (await userData(event)).settings.get(),
    noRequest
  )
  registrar.handle(
    IPC.settings.set,
    async (patch, event) => (await userData(event)).settings.set(patch),
    validateSettingsPatch
  )

  // query history and saved queries (per user)
  registerServerHistoryLibraryIpc(registrar, { users, hub })

  // dialog: refused by policy; uploads replace local paths.
  registrar.handle(
    IPC.dialog.openFile,
    () => {
      throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
    },
    validateOpenFileRequest
  )
  // Exports are downloaded in server mode (features/import-export.md).
  registrar.handle(
    IPC.dialog.saveFile,
    () => {
      throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
    },
    validateSaveFileRequest
  )
  registrar.handle(
    IPC.dialog.openDirectory,
    () => {
      throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
    },
    noRequest
  )

  // Update check (features/update-check.md): desktop only, refused by policy too. The
  // server is updated by its administrator.
  const desktopOnly = (): never => {
    throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
  }
  registrar.handle(IPC.updates.status, desktopOnly, noRequest)
  registrar.handle(IPC.updates.check, desktopOnly, noRequest)
  registrar.handle(IPC.updates.skip, desktopOnly, validateUpdateSkipRequest)

  // connections
  registrar.handle(
    IPC.connections.list,
    (_request, event) => connectionsFor(requireUser(event).user, deps),
    noRequest
  )
  registrar.handle(
    IPC.connections.save,
    async (request) => {
      await checkUploads(request.config)
      return { ...(await ops.save(request)), access: 'readwrite' as const }
    },
    validateSaveRequest
  )
  registrar.handle(
    IPC.connections.delete,
    async ({ connectionId }) => {
      connections.store.require(connectionId)
      shared.forget(connectionId)
      await deps.cancelConnectionOperations(connectionId)
      await ops.remove(connectionId)
      await access.removeConnection(connectionId)
    },
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.duplicate,
    async ({ connectionId }) => {
      const copy = await ops.duplicate(connectionId)
      // The store announced the copy before its secrets were copied: send the flags too.
      hub.sendEach('connections:changed', (socket) => connectionsFor(socket.user, deps))
      return { ...copy, access: 'readwrite' as const }
    },
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.test,
    async (request) => {
      await checkUploads(request.config)
      return ops.test(request)
    },
    validateTestRequest
  )
  const remember = async (
    sessionId: string,
    connectionId: string,
    open: boolean
  ): Promise<void> => {
    await deps.openConnections?.remember(sessionId, connectionId, open).catch((error: unknown) => {
      console.error('[connections] cannot remember the open connections', error)
    })
  }
  registrar.handle(
    IPC.connections.connect,
    async ({ connectionId }, event) => {
      const { user, sessionId } = requireUser(event)
      const status = await shared.connect(user.sub, connectionId)
      if (status.state === 'connected') await remember(sessionId, connectionId, true)
      return status
    },
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.disconnect,
    async ({ connectionId }, event) => {
      const { user, sessionId } = requireUser(event)
      await deps.cancelUserOperations(user.sub, connectionId)
      await shared.disconnect(user.sub, connectionId)
      await remember(sessionId, connectionId, false)
    },
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.reconnect,
    ({ connectionId }, event) => shared.reconnect(requireUser(event).user.sub, connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.statuses,
    async (_request, event) => {
      const { user, sessionId } = requireUser(event)
      await deps.openConnections?.resume(sessionId, user.sub).catch((error: unknown) => {
        console.error('[connections] cannot reopen the connections', error)
      })
      return shared.statuses(user.sub)
    },
    noRequest
  )

  // SSH host keys (features/ssh-host-keys.md): list for everyone, trust/remove for admins
  // (checked by policy).
  registerSshHostKeysIpc(registrar, connections.knownHosts)

  // connection import and export (admins, checked by policy). Files are read by the
  // browser; only existing uploads are kept as TLS/SSH files; passwords never leave.
  const transfer = new ConnectionTransferService({
    store: connections.store,
    secrets: connections.secrets,
    save: async (request) => {
      await checkUploads(request.config)
      return ops.save(request)
    },
    files: { mode: 'uploads', exists: (ref) => uploads.exists(ref) }
  })
  registrar.handle(
    IPC.connectionTransfer.openImportFile,
    () => {
      throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
    },
    validateImportOpenFileRequest
  )
  registrar.handle(
    IPC.connectionTransfer.preview,
    ({ text, fileName, format }, event) =>
      transfer.preview(text, {
        format: format ?? 'auto',
        owner: requireUser(event).user.sub,
        ...(fileName !== undefined ? { fileName } : {})
      }),
    validateImportPreviewRequest
  )
  registrar.handle(
    IPC.connectionTransfer.apply,
    (request, event) => transfer.apply(request, requireUser(event).user.sub),
    validateImportApplyRequest
  )
  registrar.handle(
    IPC.connectionTransfer.export,
    (request) => {
      const exported = transfer.exportContent(request, false)
      return { status: 'download' as const, ...exported }
    },
    validateExportRequest
  )

  // explorer (read access checked by policy; "connected" checked per user by the provider)
  registrar.handle(
    IPC.explorer.listDatabases,
    ({ connectionId }, event) => explorer(event).listDatabases(connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.explorer.databaseContents,
    ({ connectionId, database }, event) => explorer(event).databaseContents(connectionId, database),
    validateDatabaseRef
  )
  registrar.handle(
    IPC.explorer.listIndexes,
    (ref, event) => explorer(event).listIndexes(ref),
    validateCollectionRef
  )
  registrar.handle(
    IPC.explorer.estimatedCount,
    (ref, event) => explorer(event).estimatedCount(ref),
    validateCollectionRef
  )
  // schema sample for autocompletion (read access checked by policy)
  registrar.handle(
    IPC.schema.sample,
    (request, event) =>
      new SchemaService(shared.providerFor(requireUser(event).user.sub)).sample(request),
    validateSchemaSampleRequest
  )

  // windows: one per browser tab. New windows are opened by the browser itself.
  registrar.handle(
    IPC.windows.current,
    (_request, event) => ({ windowId: windowOf(event) }),
    noRequest
  )
  registrar.handle(
    IPC.windows.open,
    (_request, event) => {
      windowOf(event)
    },
    validateOpenWindowRequest
  )
  registrar.handle(
    IPC.windows.tabMoved,
    () => {
      throw invalidRequest('Tabs cannot be moved between browser tabs')
    },
    validateTabMovedRequest
  )
  // The browser draws its own title bar; refused by policy too.
  registrar.handle(IPC.windows.setTitleBarColors, desktopOnly, validateTitleBarColorsRequest)

  // session (per user, per browser tab)
  registrar.handle(
    IPC.session.load,
    async (_request, event) => (await userData(event)).sessions.getSession(windowOf(event)),
    noRequest
  )
  registrar.handle(
    IPC.session.save,
    async (session, event) => {
      if (!(await userData(event)).sessions.save(windowOf(event), session)) {
        throw invalidRequest('Unknown window')
      }
    },
    validateWindowSession
  )
  registrar.handle(
    IPC.session.recentTabs,
    async ({ connectionId }, event) => (await userData(event)).sessions.getRecentTabs(connectionId),
    validateRecentTabsRequest
  )
  registrar.handle(
    IPC.session.addRecentTabs,
    async ({ connectionId, tabs, activeTabId }, event) =>
      (await userData(event)).sessions.addRecentTabs(connectionId, tabs, activeTabId),
    validateAddRecentTabsRequest
  )
  registrar.handle(
    IPC.session.clearRecentTabs,
    async ({ connectionId }, event) =>
      (await userData(event)).sessions.clearRecentTabs(connectionId),
    validateRecentTabsRequest
  )

  // admin
  registrar.handle(
    IPC.admin.listUsers,
    () => {
      const local = deps.localAccounts
      if (!local) return access.listUsers()
      return access.listUsers().map((user) => {
        const state = local.stateOf(user.sub)
        return state ? { ...user, local: state } : user
      })
    },
    noRequest
  )
  registrar.handle(
    IPC.admin.addUser,
    ({ sub, name, email }) => access.addUser(sub, name, email),
    validateAddUserRequest
  )
  registrar.handle(
    IPC.admin.removeUser,
    async ({ sub }) => {
      await access.removeUser(sub)
      await deps.revokeUserCredentials(sub)
      await deps.localAccounts?.remove(sub)
    },
    validateRemoveUserRequest
  )
  registrar.handle(IPC.admin.listAssignments, () => access.listAssignments(), noRequest)
  registrar.handle(
    IPC.admin.setAssignment,
    async ({ subject, connectionId, access: level }) => {
      if (level !== null) connections.store.require(connectionId)
      await access.setAssignment(subject, connectionId, level)
    },
    validateSetAssignmentRequest
  )
  registrar.handle(
    IPC.admin.setShellGrant,
    ({ subject, granted }) => access.setShellGrant(subject, granted),
    validateSetShellGrantRequest
  )
  registrar.handle(IPC.admin.listGroups, () => access.listGroups(), noRequest)
  registrar.handle(
    IPC.admin.unreadableSecrets,
    () =>
      connections.secrets.unreadable().flatMap((connectionId) => {
        const config = connections.store.get(connectionId)
        return config ? [{ connectionId, name: config.name }] : []
      }),
    noRequest
  )
  registrar.handle(
    IPC.admin.saveGroup,
    (request) => access.saveGroup(request),
    validateSaveGroupRequest
  )
  registrar.handle(
    IPC.admin.deleteGroup,
    ({ id }) => access.deleteGroup(id),
    validateDeleteGroupRequest
  )
  registrar.handle(
    IPC.admin.setGroupMembers,
    ({ id, members }) => access.setGroupMembers(id, members),
    validateSetGroupMembersRequest
  )
  registrar.handle(
    IPC.admin.linkProviderName,
    ({ value, groupId: id }) => access.linkProviderName(value, id),
    validateLinkProviderNameRequest
  )
  registrar.handle(IPC.admin.uploadFile, (request) => uploads.save(request), validateUploadRequest)

  // query (operations owned per session)
  registrar.handle(
    IPC.query.find,
    async (request, event) => (await queries(event)).find(request),
    validateFindRequest
  )
  registrar.handle(
    IPC.query.findNext,
    async (request, event) => (await queries(event)).findNext(request),
    validateNextGroupRequest
  )
  registrar.handle(
    IPC.query.count,
    async (request, event) => (await queries(event)).count(request),
    validateCountRequest
  )
  registrar.handle(
    IPC.query.explain,
    async (request, event) => (await queries(event)).explain(request),
    validateExplainRequest
  )
  registrar.handle(
    IPC.query.cancel,
    async ({ operationId }, event) => (await queries(event)).cancel(operationId),
    validateCancelRequest
  )

  // documents (write access checked by policy)
  registrar.handle(
    IPC.documents.insert,
    (request, event) => documents(event).insert(request),
    validateInsertDocumentsRequest
  )
  registrar.handle(
    IPC.documents.replace,
    (request, event) => documents(event).replace(request),
    validateReplaceDocumentsRequest
  )
  registrar.handle(
    IPC.documents.delete,
    (request, event) => documents(event).delete(request),
    validateDeleteDocumentsRequest
  )
  registrar.handle(
    IPC.documents.paste,
    (request, event) => documents(event).paste(request),
    validatePasteDocumentsRequest
  )

  // aggregation editor (access checked by policy; cancel only the user's own operations)
  registrar.handle(
    IPC.aggregation.aggregate,
    async (request, event) => (await aggregation(event)).aggregate(request),
    validateAggregateRequest
  )
  registrar.handle(
    IPC.aggregation.aggregateNext,
    async (request, event) => (await aggregation(event)).aggregateNext(request),
    validateNextGroupRequest
  )
  registrar.handle(
    IPC.aggregation.preview,
    async (request, event) => (await aggregation(event)).preview(request),
    validateStagePreviewRequest
  )
  registrar.handle(
    IPC.aggregation.count,
    async (request, event) => (await aggregation(event)).count(request),
    validateAggregateCountRequest
  )
  registrar.handle(
    IPC.aggregation.explain,
    async (request, event) => (await aggregation(event)).explain(request),
    validateAggregateExplainRequest
  )
  registrar.handle(
    IPC.aggregation.write,
    async (request, event) => (await aggregation(event)).write(request),
    validateAggregateWriteRequest
  )
  registrar.handle(
    IPC.aggregation.cancel,
    async ({ operationId }, event) => (await aggregation(event)).cancel(operationId),
    validateAggregationCancelRequest
  )

  // schema analysis (read access checked by policy; progress / cancel: own operations only)
  registrar.handle(
    IPC.schema.analyze,
    async (request, event) => (await schemaAnalysis(event)).analyze(request),
    validateSchemaAnalysisRequest
  )
  registrar.handle(
    IPC.schema.analysisProgress,
    async ({ operationId }, event) => (await schemaAnalysis(event)).progress(operationId),
    validateSchemaOperationRequest
  )
  registrar.handle(
    IPC.schema.cancelAnalysis,
    async ({ operationId }, event) => (await schemaAnalysis(event)).cancel(operationId),
    validateSchemaOperationRequest
  )
  // database and collection statistics (read access checked by policy)
  registrar.handle(
    IPC.stats.database,
    (ref, event) => new StatsService(shared.providerFor(requireUser(event).user.sub)).database(ref),
    validateDatabaseRef
  )
  registrar.handle(
    IPC.stats.collection,
    (ref, event) =>
      new StatsService(shared.providerFor(requireUser(event).user.sub)).collection(ref),
    validateCollectionRef
  )
  // chart view (read access checked by policy; cancel only the user's own operations)
  registrar.handle(
    IPC.charts.read,
    async (request, event) => (await charts(event)).read(request),
    validateChartReadRequest
  )
  registrar.handle(
    IPC.charts.cancel,
    async ({ operationId }, event) => (await charts(event)).cancel(operationId),
    validateChartCancelRequest
  )

  // bulk changes (write access checked by policy; cancel only the user's own operations)
  registrar.handle(
    IPC.bulk.preview,
    (request, event) => bulk(event).preview(request),
    validateBulkPreviewRequest
  )
  registrar.handle(
    IPC.bulk.update,
    (request, event) => bulk(event).update(request),
    validateBulkUpdateRequest
  )
  registrar.handle(
    IPC.bulk.delete,
    (request, event) => bulk(event).delete(request),
    validateBulkDeleteRequest
  )
  registrar.handle(
    IPC.bulk.cancel,
    ({ operationId }, event) => bulk(event).cancel(operationId),
    validateBulkCancelRequest
  )
  registrar.handle(
    IPC.bulk.count,
    (request, event) => bulk(event).count(request),
    validateBulkCountRequest
  )
  registrar.handle(
    IPC.bulk.progress,
    ({ operationId }, event) => Promise.resolve(bulk(event).progress(operationId)),
    validateBulkProgressRequest
  )
  registrar.handle(
    IPC.bulk.backup,
    (request, event) => bulk(event).backup(request),
    validateBulkBackupRequest
  )

  // databases and collections (write access checked by policy; typed confirmation from the
  // shared configuration)
  registerDatabaseAdminIpc(
    registrar,
    (event) =>
      new DatabaseAdminService(shared.providerFor(requireUser(event).user.sub), {
        typedConfirmationRequired: (connectionId) =>
          connections.store.require(connectionId).appearance.typedConfirmation
      })
  )

  // MongoDB users and roles (features/users-and-roles.md): listing needs read access to
  // the connection; every change needs write access and global admin (checked by policy).
  registerUsersIpc(
    registrar,
    (event) =>
      new UsersService(shared.providerFor(requireUser(event).user.sub), {
        typedConfirmationRequired: (connectionId) =>
          connections.store.require(connectionId).appearance.typedConfirmation
      })
  )

  // SmartShell (admins only for now, plus read access to the connection for shell:start:
  // checked by policy). Sessions are owned by the socket; the user must have opened the
  // connection, like every other operation.
  registerShellIpc(registrar, {
    shell: deps.shell,
    checkStart: (owner, { connectionId }) => {
      if (owner.sub === undefined || !shared.isConnected(owner.sub, connectionId)) {
        throw new IpcRequestError(CONNECTION_ERROR_CODES.notConnected, 'Connection is not open')
      }
    }
  })

  // Server status and profiler (features/server-status.md, features/profiler.md): viewing
  // needs read access, killOp and profiler changes write access (checked by policy). The
  // services are stateless, so they are built per request on the user's own provider.
  const typedConfirmation = (connectionId: string): boolean =>
    connections.store.require(connectionId).appearance.typedConfirmation
  registerServerStatusIpc(registrar, (event) => {
    const provider = shared.providerFor(requireUser(event).user.sub)
    return {
      serverStatus: new ServerStatusService(provider, {
        typedConfirmationRequired: typedConfirmation
      }),
      profiler: new ProfilerService(provider, { typedConfirmationRequired: typedConfirmation })
    }
  })

  // indexes (read / write access checked by policy)
  registrar.handle(
    IPC.indexes.list,
    (ref, event) => indexes(event).list(ref),
    validateCollectionRef
  )
  registrar.handle(
    IPC.indexes.create,
    (request, event) => indexes(event).create(request),
    validateCreateIndexRequest
  )
  registrar.handle(
    IPC.indexes.drop,
    (request, event) => indexes(event).drop(request),
    validateDropIndexRequest
  )
  registrar.handle(
    IPC.indexes.setHidden,
    (request, event) => indexes(event).setHidden(request),
    validateSetIndexHiddenRequest
  )
  registrar.handle(
    IPC.indexes.cancelBuild,
    (request, event) => indexes(event).cancelBuild(request),
    validateCancelIndexBuildRequest
  )

  return {
    async cancelWhere(match, connectionId) {
      await Promise.all(
        cancellable
          .filter((entry) => match(entry.sub))
          .map((entry) => entry.service.cancelAll(connectionId))
      )
    }
  }
}
