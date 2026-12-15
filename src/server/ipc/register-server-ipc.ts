import { validateSettingsPatch } from '../../main/ipc/settings'
import {
  createConnectionOps,
  validateConnectionIdRequest,
  validateSaveRequest,
  validateTestRequest
} from '../../main/ipc/connections'
import { validateOpenFileRequest } from '../../main/ipc/dialog-handlers'
import { IpcRequestError, invalidRequest } from '../../main/ipc/errors'
import { validateCollectionRef, validateDatabaseRef } from '../../main/ipc/explorer'
import { noRequest, plainObjectRequest, type InvokeEventLike } from '../../main/ipc/handler'
import {
  validateCancelRequest,
  validateCountRequest,
  validateExplainRequest,
  validateFindRequest
} from '../../main/ipc/query'
import {
  validateAddRecentTabsRequest,
  validateRecentTabsRequest,
  validateWindowSession
} from '../../main/ipc/session'
import { validateOpenWindowRequest, validateTabMovedRequest } from '../../main/ipc/windows'
import { IPC } from '@shared/ipc-contract'
import {
  ACCESS_LEVELS,
  type AccessLevel,
  type AddUserRequest,
  type CurrentUser,
  type RemoveUserRequest,
  type SetAssignmentRequest
} from '@shared/types/auth'
import type { ConnectionConfig, SavedConnection } from '@shared/types/connection'
import { AUTH_ERROR_CODES } from '@shared/types/ipc'
import type { AppInfo } from '@shared/types/settings'
import type { ConnectionServices } from '../../main/services/connections'
import { ExplorerService } from '../../main/services/explorer/explorer-service'
import type { QueryService } from '../../main/services/query/query-service'
import type { AccessStore } from '../access/access-store'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_SUB_LENGTH } from '../config'
import { connectionViewFor, requireUploadRefs } from '../connections/connection-view'
import type { SharedConnections } from '../connections/shared-connections'
import type { UploadStore } from '../uploads/upload-store'
import { validateUploadRequest } from '../uploads/upload-store'
import type { UserData, UserDataRegistry } from '../users/user-data'
import type { SocketHub } from '../ws/socket-hub'
import { requireUser, type ServerRegistrar } from './server-registrar'

export interface ServerIpcDeps {
  version: string
  access: AccessStore
  connections: ConnectionServices
  shared: SharedConnections
  uploads: UploadStore
  users: UserDataRegistry
  hub: SocketHub
  /** The QueryService of one session (operations are owned per session). */
  queriesFor: (sessionId: string, sub: string) => Promise<QueryService>
  /** Cancels a user's running operations on a connection, in every session. */
  cancelUserOperations: (sub: string, connectionId: string) => Promise<void>
  /** Cancels everybody's running operations on a connection. */
  cancelConnectionOperations: (connectionId: string) => Promise<void>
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

export function validateSetAssignmentRequest(raw: unknown): SetAssignmentRequest {
  const request = plainObjectRequest(raw)
  const access = request['access'] ?? null
  if (access !== null && !(ACCESS_LEVELS as readonly unknown[]).includes(access)) {
    throw invalidRequest(`access must be one of ${ACCESS_LEVELS.join(', ')} or null`)
  }
  return {
    sub: requiredString(request, 'sub', MAX_SUB_LENGTH),
    connectionId: requiredString(request, 'connectionId', 128),
    access: access as AccessLevel | null
  }
}

/**
 * Registers every invoke channel for server mode. Requests are validated by the same
 * validators as in Electron; `ServerRegistrar` enforces `CHANNEL_POLICY` before any of these
 * handlers runs, so they only deal with the per-user side (whose settings, which socket…).
 */
export function registerServerIpc(registrar: ServerRegistrar, deps: ServerIpcDeps): void {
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

  /** Uploaded files referenced by a configuration must exist. */
  const checkUploads = async (config: ConnectionConfig): Promise<void> => {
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
      user: event.user ? { ...event.user.user } : null,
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

  // dialog: refused by policy; uploads replace local paths.
  registrar.handle(
    IPC.dialog.openFile,
    () => {
      throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
    },
    validateOpenFileRequest
  )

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
  registrar.handle(
    IPC.connections.connect,
    ({ connectionId }, event) => shared.connect(requireUser(event).user.sub, connectionId),
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.disconnect,
    async ({ connectionId }, event) => {
      const sub = requireUser(event).user.sub
      await deps.cancelUserOperations(sub, connectionId)
      await shared.disconnect(sub, connectionId)
    },
    validateConnectionIdRequest
  )
  registrar.handle(
    IPC.connections.statuses,
    (_request, event) => shared.statuses(requireUser(event).user.sub),
    noRequest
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
  registrar.handle(IPC.admin.listUsers, () => access.listUsers(), noRequest)
  registrar.handle(
    IPC.admin.addUser,
    ({ sub, name, email }) => access.addUser(sub, name, email),
    validateAddUserRequest
  )
  registrar.handle(
    IPC.admin.removeUser,
    ({ sub }) => access.removeUser(sub),
    validateRemoveUserRequest
  )
  registrar.handle(IPC.admin.listAssignments, () => access.listAssignments(), noRequest)
  registrar.handle(
    IPC.admin.setAssignment,
    async ({ sub, connectionId, access: level }) => {
      if (level !== null) connections.store.require(connectionId)
      await access.setAssignment(sub, connectionId, level)
    },
    validateSetAssignmentRequest
  )
  registrar.handle(IPC.admin.uploadFile, (request) => uploads.save(request), validateUploadRequest)

  // query (operations owned per session)
  registrar.handle(
    IPC.query.find,
    async (request, event) => (await queries(event)).find(request),
    validateFindRequest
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
}
