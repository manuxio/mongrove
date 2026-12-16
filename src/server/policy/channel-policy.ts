import { IPC, type InvokeChannel, type InvokeRequest } from '@shared/ipc-contract'
import type { AccessLevel, CurrentUser } from '@shared/types/auth'
import { AUTH_ERROR_CODES } from '@shared/types/ipc'
import { IpcRequestError } from '../../main/ipc/errors'

/**
 * Authorization policy of an invoke channel (features/server-mode.md, "Authorization"):
 * - `public`: anyone, even without a session;
 * - `user`: any signed-in user (the handler works on that user's own data);
 * - `admin`: global admins only;
 * - `denied`: never available in server mode (e.g. native file dialogs);
 * - `{ connection }`: needs that access level to the connection named in the request;
 *   with `adminOnly`, the user must also be a global admin.
 */
export type ChannelPolicy<C extends InvokeChannel = InvokeChannel> =
  'public' | 'user' | 'admin' | 'denied' | ConnectionPolicy<C>

export interface ConnectionPolicy<C extends InvokeChannel = InvokeChannel> {
  connection: 'read' | 'write'
  /** Extracts the connection id from the validated request. (Method syntax: bivariant.) */
  connectionId(request: InvokeRequest<C>): string
  /** Global admins only, on top of the access level. */
  adminOnly?: true
}

/** One policy per channel. A channel added to the contract without a policy does not compile. */
export type ChannelPolicyTable = { readonly [C in InvokeChannel]: ChannelPolicy<C> }

const read = <C extends InvokeChannel>(
  connectionId: (request: InvokeRequest<C>) => string
): ConnectionPolicy<C> => ({ connection: 'read', connectionId })

const write = <C extends InvokeChannel>(
  connectionId: (request: InvokeRequest<C>) => string
): ConnectionPolicy<C> => ({ connection: 'write', connectionId })

/** Read access to the connection, for global admins only. */
const adminRead = <C extends InvokeChannel>(
  connectionId: (request: InvokeRequest<C>) => string
): ConnectionPolicy<C> => ({ connection: 'read', connectionId, adminOnly: true })

/** Write access to the connection, for global admins only. */
const adminWrite = <C extends InvokeChannel>(
  connectionId: (request: InvokeRequest<C>) => string
): ConnectionPolicy<C> => ({ connection: 'write', connectionId, adminOnly: true })

const byConnectionId = (request: { connectionId: string }): string => request.connectionId

export const CHANNEL_POLICY: ChannelPolicyTable = {
  [IPC.app.getInfo]: 'public',

  [IPC.settings.get]: 'user',
  [IPC.settings.set]: 'user',

  // The user's own history and saved queries (query text only, no connection access).
  [IPC.history.list]: 'user',
  [IPC.history.add]: 'user',
  [IPC.history.update]: 'user',
  [IPC.history.remove]: 'user',
  [IPC.history.clear]: 'user',
  [IPC.history.import]: 'user',
  [IPC.library.get]: 'user',
  [IPC.library.save]: 'user',
  [IPC.library.savePipeline]: 'user',
  [IPC.library.delete]: 'user',
  [IPC.library.setDefault]: 'user',

  // Uploads replace local file paths in server mode.
  [IPC.dialog.openFile]: 'denied',

  // Filtered to the user's assignments by the handler.
  [IPC.connections.list]: 'user',
  [IPC.connections.save]: 'admin',
  [IPC.connections.delete]: 'admin',
  [IPC.connections.duplicate]: 'admin',
  [IPC.connections.test]: 'admin',
  [IPC.connections.connect]: read(byConnectionId),
  // Only ever touches the user's own state; must work even after access was revoked.
  [IPC.connections.disconnect]: 'user',
  [IPC.connections.statuses]: 'user',

  [IPC.explorer.listDatabases]: read(byConnectionId),
  [IPC.explorer.databaseContents]: read(byConnectionId),
  [IPC.explorer.listIndexes]: read(byConnectionId),
  [IPC.explorer.estimatedCount]: read(byConnectionId),
  // Read-only $sample; returns field paths and type names only.
  [IPC.schema.sample]: read(byConnectionId),

  [IPC.windows.current]: 'user',
  [IPC.windows.open]: 'user',
  [IPC.windows.tabMoved]: 'user',

  [IPC.session.load]: 'user',
  [IPC.session.save]: 'user',
  [IPC.session.recentTabs]: 'user',
  [IPC.session.addRecentTabs]: 'user',
  [IPC.session.clearRecentTabs]: 'user',

  [IPC.admin.listUsers]: 'admin',
  [IPC.admin.addUser]: 'admin',
  [IPC.admin.removeUser]: 'admin',
  [IPC.admin.listAssignments]: 'admin',
  [IPC.admin.setAssignment]: 'admin',
  [IPC.admin.listGroups]: 'admin',
  [IPC.admin.saveGroup]: 'admin',
  [IPC.admin.deleteGroup]: 'admin',
  [IPC.admin.setGroupMembers]: 'admin',
  [IPC.admin.linkProviderName]: 'admin',
  [IPC.admin.uploadFile]: 'admin',

  [IPC.query.find]: read(byConnectionId),
  [IPC.query.count]: read(byConnectionId),
  [IPC.query.explain]: read(byConnectionId),
  // Operations are owned per session: cancel only finds the caller's own.
  [IPC.query.cancel]: 'user',

  [IPC.documents.insert]: write(byConnectionId),
  [IPC.documents.replace]: write(byConnectionId),
  [IPC.documents.delete]: write(byConnectionId),
  [IPC.documents.paste]: write(byConnectionId),

  // Aggregation editor (features/aggregation-editor.md): reading pipelines need read access
  // (the service refuses $out / $merge on them); a pipeline ending with $out / $merge runs
  // only on its own channel, which needs write access.
  [IPC.aggregation.aggregate]: read(byConnectionId),
  [IPC.aggregation.preview]: read(byConnectionId),
  [IPC.aggregation.count]: read(byConnectionId),
  [IPC.aggregation.explain]: read(byConnectionId),
  [IPC.aggregation.write]: write(byConnectionId),
  [IPC.aggregation.cancel]: 'user',

  // Bulk changes (features/bulk-changes.md): the preview is part of a write, so it needs
  // write access too; cancel only stops the user's own operations.
  [IPC.bulk.preview]: write(byConnectionId),
  [IPC.bulk.update]: write(byConnectionId),
  [IPC.bulk.delete]: write(byConnectionId),
  [IPC.bulk.cancel]: 'user',

  // Collection options (validation rules) are read like the explorer; every change writes.
  [IPC.databaseAdmin.createCollection]: write(byConnectionId),
  [IPC.databaseAdmin.dropDatabase]: write(byConnectionId),
  [IPC.databaseAdmin.dropCollection]: write(byConnectionId),
  [IPC.databaseAdmin.renameCollection]: write(byConnectionId),
  [IPC.databaseAdmin.collectionOptions]: read(byConnectionId),
  [IPC.databaseAdmin.setValidation]: write(byConnectionId),

  [IPC.indexes.list]: read(byConnectionId),
  [IPC.indexes.create]: write(byConnectionId),
  [IPC.indexes.drop]: write(byConnectionId),
  [IPC.indexes.setHidden]: write(byConnectionId),

  // MongoDB users and roles (features/users-and-roles.md): reading needs read access (the
  // MongoDB server still checks viewUser / viewRole); every change is very privileged, so it
  // needs write access and global admin.
  [IPC.users.list]: read(byConnectionId),
  [IPC.users.get]: read(byConnectionId),
  [IPC.users.listRoles]: read(byConnectionId),
  [IPC.users.getRole]: read(byConnectionId),
  [IPC.users.create]: adminWrite(byConnectionId),
  [IPC.users.update]: adminWrite(byConnectionId),
  [IPC.users.grantRoles]: adminWrite(byConnectionId),
  [IPC.users.revokeRoles]: adminWrite(byConnectionId),
  [IPC.users.drop]: adminWrite(byConnectionId),
  [IPC.users.createRole]: adminWrite(byConnectionId),
  [IPC.users.updateRole]: adminWrite(byConnectionId),
  [IPC.users.dropRole]: adminWrite(byConnectionId),

  // MCP: each user manages their own tokens, grants and confirmations (checked by owner in
  // the handlers); admins manage the switch, the connection settings and everybody's tokens.
  [IPC.mcp.status]: 'user',
  [IPC.mcp.listTokens]: 'user',
  [IPC.mcp.createToken]: 'user',
  [IPC.mcp.revokeToken]: 'user',
  [IPC.mcp.listGrants]: 'user',
  [IPC.mcp.revokeGrant]: 'user',
  [IPC.mcp.answerConfirmation]: 'user',
  [IPC.mcp.setEnabled]: 'admin',
  [IPC.mcp.setConnectionSettings]: 'admin',
  [IPC.mcp.connectionDatabases]: 'admin',
  [IPC.mcp.listAllCredentials]: 'admin',
  [IPC.mcp.adminRevoke]: 'admin',
  [IPC.mcp.listActivity]: 'admin',

  // SmartShell (features/smartshell.md): global admins only until per-user SmartShell grants
  // exist. Starting needs read access to the connection; a user without write access gets
  // the read-only guard. The other channels carry only a session id: ShellService checks
  // that the session belongs to the caller's socket.
  [IPC.shell.start]: adminRead(byConnectionId),
  [IPC.shell.evaluate]: 'admin',
  [IPC.shell.complete]: 'admin',
  [IPC.shell.setLocked]: 'admin',
  [IPC.shell.interrupt]: 'admin',
  [IPC.shell.restart]: 'admin',
  [IPC.shell.close]: 'admin'
}

/** Looks up a user's access to a connection (null = none). */
export type AccessLookup = (user: CurrentUser, connectionId: string) => AccessLevel | null

export function isConnectionPolicy(policy: ChannelPolicy): policy is ConnectionPolicy {
  return typeof policy === 'object'
}

/**
 * Enforces `policy` for `user` (null = no session) and the validated `request`. Throws an
 * `IpcRequestError` with an `errors:auth.*` code when the call is not allowed.
 */
export function authorize<C extends InvokeChannel>(
  policy: ChannelPolicy<C>,
  user: CurrentUser | null,
  request: InvokeRequest<C>,
  accessOf: AccessLookup
): void {
  if (policy === 'public') return
  if (user === null) {
    throw new IpcRequestError(AUTH_ERROR_CODES.unauthenticated, 'Not signed in')
  }
  if (policy === 'user') return
  if (policy === 'denied') {
    throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Not available in server mode')
  }
  if (policy === 'admin') {
    if (!user.isAdmin) throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Admins only')
    return
  }
  if (policy.adminOnly && !user.isAdmin) {
    throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'Admins only')
  }
  const access = accessOf(user, policy.connectionId(request))
  if (access === null) {
    throw new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'No access to this connection')
  }
  if (policy.connection === 'write' && access !== 'readwrite') {
    throw new IpcRequestError(AUTH_ERROR_CODES.readOnlyAccess, 'Read-only access')
  }
}

/** Every invoke channel of the contract, from the `IPC` name table. */
export function allInvokeChannels(): InvokeChannel[] {
  return Object.values(IPC).flatMap((domain) => Object.values(domain) as InvokeChannel[])
}
