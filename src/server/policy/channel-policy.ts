import { IPC, type InvokeChannel, type InvokeRequest } from '@shared/ipc-contract'
import type { AccessLevel, CurrentUser } from '@shared/types/auth'
import { AUTH_ERROR_CODES } from '@shared/types/ipc'
import { IpcRequestError } from '../../main/ipc/errors'

/**
 * Authorization policy of an invoke channel (features/server-mode.md, "Authorization"):
 * - `public`: anyone, even without a session;
 * - `user`: any signed-in user (the handler works on that user's own data);
 * - `admin`: global admins only;
 * - `shell`: users with the SmartShell permission (features/smartshell.md, rule 6);
 * - `denied`: never available in server mode (e.g. native file dialogs);
 * - `{ connection }`: needs that access level to the connection named in the request;
 *   with `shell`, the user must also have the SmartShell permission.
 */
export type ChannelPolicy<C extends InvokeChannel = InvokeChannel> =
  'public' | 'user' | 'admin' | 'shell' | 'denied' | ConnectionPolicy<C>

export interface ConnectionPolicy<C extends InvokeChannel = InvokeChannel> {
  connection: 'read' | 'write'
  /** Extracts the connection id from the validated request. (Method syntax: bivariant.) */
  connectionId(request: InvokeRequest<C>): string
  /** The SmartShell permission, on top of the access level. */
  shell?: true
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

/** Read access to the connection, for users with the SmartShell permission. */
const shellRead = <C extends InvokeChannel>(
  connectionId: (request: InvokeRequest<C>) => string
): ConnectionPolicy<C> => ({ connection: 'read', connectionId, shell: true })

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
  [IPC.library.saveScript]: 'user',
  [IPC.library.delete]: 'user',
  [IPC.library.setDefault]: 'user',

  // Uploads replace local file paths in server mode; exports are downloaded.
  [IPC.dialog.openFile]: 'denied',
  [IPC.dialog.saveFile]: 'denied',
  [IPC.dialog.openDirectory]: 'denied',

  // Filtered to the user's assignments by the handler.
  [IPC.connections.list]: 'user',
  [IPC.connections.save]: 'admin',
  [IPC.connections.delete]: 'admin',
  [IPC.connections.duplicate]: 'admin',
  [IPC.connections.test]: 'admin',
  [IPC.connections.connect]: read(byConnectionId),
  [IPC.connections.reconnect]: read(byConnectionId),
  // Only ever touches the user's own state; must work even after access was revoked.
  [IPC.connections.disconnect]: 'user',
  [IPC.connections.statuses]: 'user',

  // SSH host keys (features/ssh-host-keys.md): one store for the whole server. Keys are
  // public, so everyone may list them; only admins decide which hosts are trusted.
  [IPC.sshHostKeys.list]: 'user',
  [IPC.sshHostKeys.trust]: 'admin',
  [IPC.sshHostKeys.remove]: 'admin',

  // Connection import and export (features/connection-import-export.md): connections are
  // owned by the server and managed by admins. The browser reads files itself: no native
  // dialog. Passwords are never exported in server mode (checked by the handler).
  [IPC.connectionTransfer.openImportFile]: 'denied',
  [IPC.connectionTransfer.preview]: 'admin',
  [IPC.connectionTransfer.apply]: 'admin',
  [IPC.connectionTransfer.export]: 'admin',

  [IPC.explorer.listDatabases]: read(byConnectionId),
  [IPC.explorer.databaseContents]: read(byConnectionId),
  [IPC.explorer.listIndexes]: read(byConnectionId),
  [IPC.explorer.estimatedCount]: read(byConnectionId),
  // Read-only $sample; returns field paths and type names only.
  [IPC.schema.sample]: read(byConnectionId),
  // Schema analysis and statistics (features/schema-analysis.md,
  // features/database-statistics.md): read access; progress and cancel only reach the user's
  // own operations (one service per user).
  [IPC.schema.analyze]: read(byConnectionId),
  [IPC.schema.analysisProgress]: 'user',
  [IPC.schema.cancelAnalysis]: 'user',
  [IPC.stats.database]: read(byConnectionId),
  [IPC.stats.collection]: read(byConnectionId),

  [IPC.windows.current]: 'user',
  [IPC.windows.open]: 'user',
  [IPC.windows.tabMoved]: 'user',
  // Desktop window chrome (features/frameless-window.md): the browser draws its own.
  [IPC.windows.setTitleBarColors]: 'denied',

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
  [IPC.admin.setShellGrant]: 'admin',
  [IPC.admin.listGroups]: 'admin',
  [IPC.admin.unreadableSecrets]: 'admin',
  [IPC.admin.saveGroup]: 'admin',
  [IPC.admin.deleteGroup]: 'admin',
  [IPC.admin.setGroupMembers]: 'admin',
  [IPC.admin.linkProviderName]: 'admin',
  [IPC.admin.createLocalUser]: 'admin',
  [IPC.admin.resetLocalPassword]: 'admin',
  [IPC.admin.resetLocalTotp]: 'admin',
  [IPC.admin.setLocalUserDisabled]: 'admin',
  [IPC.admin.uploadFile]: 'admin',

  [IPC.query.find]: read(byConnectionId),
  [IPC.query.findNext]: read(byConnectionId),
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
  [IPC.aggregation.aggregateNext]: read(byConnectionId),
  [IPC.aggregation.preview]: read(byConnectionId),
  [IPC.aggregation.count]: read(byConnectionId),
  [IPC.aggregation.explain]: read(byConnectionId),
  [IPC.aggregation.write]: write(byConnectionId),
  [IPC.aggregation.cancel]: 'user',

  // Chart view (features/query-charts.md): the same read access as query:find (the service
  // refuses $out / $merge); cancel only reaches the user's own operations.
  [IPC.charts.read]: read(byConnectionId),
  [IPC.charts.cancel]: 'user',

  // Bulk changes (features/bulk-changes.md): the preview, the live count and the backup are
  // part of a write, so they need write access too; cancel and progress only reach the
  // user's own operations (one service per user).
  [IPC.bulk.preview]: write(byConnectionId),
  [IPC.bulk.update]: write(byConnectionId),
  [IPC.bulk.delete]: write(byConnectionId),
  [IPC.bulk.cancel]: 'user',
  [IPC.bulk.count]: write(byConnectionId),
  [IPC.bulk.progress]: 'user',
  [IPC.bulk.backup]: write(byConnectionId),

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
  [IPC.indexes.cancelBuild]: write(byConnectionId),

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
  // Desktop MCP server (127.0.0.1, bearer token, stdio, client approval): not in server mode.
  [IPC.mcp.desktopStatus]: 'denied',
  [IPC.mcp.desktopUpdate]: 'denied',
  [IPC.mcp.revealToken]: 'denied',
  [IPC.mcp.rotateToken]: 'denied',
  [IPC.mcp.revokeClient]: 'denied',
  [IPC.mcp.answerClientApproval]: 'denied',
  [IPC.mcp.pendingPrompts]: 'denied',

  // SmartShell (features/smartshell.md, rule 6): users with the SmartShell permission
  // (granted by an admin to them or to one of their groups; admins always). Starting also
  // needs read access to the connection; a user without write access gets the read-only
  // guard. The other channels carry only a session id: ShellService checks that the session
  // belongs to the caller's socket.
  [IPC.shell.start]: shellRead(byConnectionId),
  [IPC.shell.evaluate]: 'shell',
  [IPC.shell.complete]: 'shell',
  [IPC.shell.setLocked]: 'shell',
  [IPC.shell.interrupt]: 'shell',
  [IPC.shell.restart]: 'shell',
  [IPC.shell.close]: 'shell',

  // GridFS (features/gridfs.md): listing, previews and links (media playback, downloads)
  // read; upload links, delete and rename write. The HTTP route checks access again on
  // every request. Downloads and uploads through native dialogs are desktop only.
  [IPC.gridfs.list]: read(byConnectionId),
  [IPC.gridfs.count]: read(byConnectionId),
  [IPC.gridfs.stats]: read(byConnectionId),
  [IPC.gridfs.previewText]: read(byConnectionId),
  [IPC.gridfs.createLink]: read(byConnectionId),
  [IPC.gridfs.delete]: write(byConnectionId),
  [IPC.gridfs.rename]: write(byConnectionId),
  [IPC.gridfs.createUploadLink]: write(byConnectionId),
  [IPC.gridfs.download]: 'denied',
  [IPC.gridfs.upload]: 'denied',
  [IPC.gridfs.cancelTransfer]: 'denied',

  // Server status and profiler (features/server-status.md, features/profiler.md): viewing
  // needs read access; killing an operation and changing the profiler are writes.
  [IPC.serverStatus.overview]: read(byConnectionId),
  [IPC.serverStatus.raw]: read(byConnectionId),
  [IPC.serverStatus.currentOp]: read(byConnectionId),
  [IPC.serverStatus.killOp]: write(byConnectionId),
  [IPC.profiler.status]: read(byConnectionId),
  [IPC.profiler.setLevel]: write(byConnectionId),
  [IPC.profiler.slowQueries]: read(byConnectionId),

  // Import / export (features/import-export.md): exporting and its preview read the
  // connection; importing writes. The import preview reads only the user's own upload. Jobs
  // are per user (the handlers look them up by owner).
  [IPC.importExport.export]: read(byConnectionId),
  [IPC.importExport.previewExport]: read(byConnectionId),
  [IPC.importExport.import]: write(byConnectionId),
  [IPC.importExport.previewImport]: 'user',
  [IPC.jobs.list]: 'user',
  [IPC.jobs.cancel]: 'user',
  [IPC.jobs.dismiss]: 'user',

  // Update check (features/update-check.md): desktop only; the server's administrator
  // updates the server, and users must not make it contact GitHub.
  [IPC.updates.status]: 'denied',
  [IPC.updates.check]: 'denied',
  [IPC.updates.skip]: 'denied'
}

/** Looks up a user's access to a connection (null = none). */
export type AccessLookup = (user: CurrentUser, connectionId: string) => AccessLevel | null

/** Whether a user has the SmartShell permission. */
export type ShellLookup = (user: CurrentUser) => boolean

/** From the user record alone (the server passes a live lookup from the access store). */
export const shellFromUser: ShellLookup = (user) => user.isAdmin || user.canUseShell === true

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
  accessOf: AccessLookup,
  shellOf: ShellLookup = shellFromUser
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
  const shellRefused = (): IpcRequestError =>
    new IpcRequestError(AUTH_ERROR_CODES.forbidden, 'SmartShell not granted')
  if (policy === 'shell') {
    if (!shellOf(user)) throw shellRefused()
    return
  }
  if (policy.shell && !shellOf(user)) throw shellRefused()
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
  // Server-side JavaScript is for users who may write (features/server-mode.md,
  // "Authorization"). SmartShell channels are governed by the shell's own guard.
  if (access !== 'readwrite' && !policy.shell && containsServerJavaScript(request)) {
    throw new IpcRequestError(
      AUTH_ERROR_CODES.serverJavaScript,
      'Server-side JavaScript needs read and write access'
    )
  }
}

/** MongoDB operators that run JavaScript on the database server. */
const SERVER_JS_OPERATOR = /\$(?:where|function|accumulator)(?![A-Za-z0-9_$])/

/**
 * The text as a JavaScript string literal would read it: query texts are parsed with the
 * shell parser, so `"\u0024where"`, `"\x24where"` or a line continuation could spell an
 * operator. Numeric escapes are decoded, line continuations and other backslashes removed.
 */
function unescapeLiteral(text: string): string {
  if (!text.includes('\\')) return text
  return text
    .replace(/\\\r?\n|\\[\u2028\u2029]/g, '')
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/\\([0-7]{1,3})/g, (_, octal: string) => codePoint(parseInt(octal, 8)))
    .replace(/\\/g, '')
}

function codePoint(value: number): string {
  return value <= 0x10ffff ? String.fromCodePoint(value) : ''
}

/**
 * Whether a request mentions `$where`, `$function` or `$accumulator` anywhere: in a key, or
 * in a string (query and pipeline texts are shell syntax, checked before parsing). Errs on
 * the side of refusing: the same word inside a quoted value is refused too.
 */
export function containsServerJavaScript(value: unknown, depth = 0): boolean {
  if (depth > 64) return true
  if (typeof value === 'string') return SERVER_JS_OPERATOR.test(unescapeLiteral(value))
  if (typeof value !== 'object' || value === null) return false
  if (Array.isArray(value)) return value.some((item) => containsServerJavaScript(item, depth + 1))
  return Object.entries(value as Record<string, unknown>).some(
    ([key, item]) =>
      SERVER_JS_OPERATOR.test(unescapeLiteral(key)) || containsServerJavaScript(item, depth + 1)
  )
}

/** Every invoke channel of the contract, from the `IPC` name table. */
export function allInvokeChannels(): InvokeChannel[] {
  return Object.values(IPC).flatMap((domain) => Object.values(domain) as InvokeChannel[])
}
