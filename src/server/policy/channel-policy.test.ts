import { IPC, type InvokeChannel, type InvokeRequest } from '@shared/ipc-contract'
import type { AccessLevel, CurrentUser } from '@shared/types/auth'
import { AUTH_ERROR_CODES } from '@shared/types/ipc'
import { DEFAULT_EXPORT_OPTIONS, DEFAULT_IMPORT_OPTIONS } from '@shared/types/import-export'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { InvokeUserContext } from '../../main/ipc/handler'
import { IpcRequestError } from '../../main/ipc/errors'
import { ALICE, connectionConfig, createTestApp, type TestApp } from '../test-support'
import {
  CHANNEL_POLICY,
  allInvokeChannels,
  authorize,
  containsServerJavaScript,
  isConnectionPolicy,
  type ChannelPolicy
} from './channel-policy'

const CONNECTION_ID = 'c1'
/** Port of the in-memory MongoDB, set before the matrix runs (requests read it lazily). */
let mongoPort = 27017
const query = { filter: '{}', projection: '', sort: '', skip: 0, limit: 0 }
const tabs = [{ tab: { id: 't1' }, state: {} }]
const exportPreview = {
  connectionId: CONNECTION_ID,
  source: { kind: 'namespaces', namespaces: [{ database: 'db', collection: 'c' }] },
  format: 'json',
  options: { ...DEFAULT_EXPORT_OPTIONS, fields: [] }
}
const bucket = { connectionId: CONNECTION_ID, database: 'db', bucket: 'fs' }
const gridFsFilter = { filename: '', filenameMode: 'contains', query: '', uploadedWithinDays: null }

/** A valid request for every channel, so validation passes and the policy decides. */
const REQUESTS: { readonly [C in InvokeChannel]: unknown } = {
  [IPC.app.getInfo]: undefined,
  [IPC.settings.get]: undefined,
  [IPC.settings.set]: { theme: 'dark' },
  [IPC.history.list]: undefined,
  [IPC.history.add]: {
    type: 'find',
    connectionId: CONNECTION_ID,
    connectionName: 'Test',
    environment: 'none',
    database: 'db',
    collection: 'c',
    query,
    text: null,
    durationMs: 1,
    resultCount: 0,
    hasMore: false,
    outcome: 'success',
    error: null
  },
  [IPC.history.update]: { id: 'missing', note: 'n' },
  [IPC.history.remove]: { ids: ['missing'] },
  [IPC.history.clear]: undefined,
  [IPC.history.import]: { entries: [] },
  [IPC.library.get]: undefined,
  [IPC.library.save]: {
    name: 'Saved',
    scope: 'collection',
    database: 'db',
    collection: 'c',
    query
  },
  [IPC.library.savePipeline]: {
    name: 'Saved pipeline',
    scope: 'collection',
    database: 'db',
    collection: 'c',
    stages: [{ operator: '$match', body: '{}', enabled: true, name: '' }]
  },
  [IPC.library.saveScript]: {
    name: 'Saved script',
    scope: 'connection',
    connectionId: 'conn',
    code: 'db.c.find()'
  },
  [IPC.library.delete]: { id: 'missing' },
  [IPC.library.setDefault]: { database: 'db', collection: 'c', query: null },
  [IPC.dialog.openFile]: { kind: 'pem' },
  [IPC.dialog.saveFile]: { defaultName: 'c.json', format: 'json' },
  [IPC.dialog.openDirectory]: undefined,
  [IPC.connections.list]: undefined,
  [IPC.connections.save]: { config: connectionConfig('new-conn', 27017), secrets: {} },
  [IPC.connections.delete]: { connectionId: 'missing' },
  [IPC.connections.duplicate]: { connectionId: 'missing' },
  get [IPC.connections.test]() {
    return { config: connectionConfig('t', mongoPort), secrets: {} }
  },
  [IPC.connections.connect]: { connectionId: CONNECTION_ID },
  [IPC.connections.disconnect]: { connectionId: CONNECTION_ID },
  [IPC.connections.reconnect]: { connectionId: CONNECTION_ID },
  [IPC.connections.statuses]: undefined,
  [IPC.sshHostKeys.list]: undefined,
  [IPC.sshHostKeys.trust]: {
    host: 'ssh.example.test',
    port: 22,
    keyType: 'ssh-ed25519',
    fingerprint: `SHA256:${'A'.repeat(43)}`
  },
  [IPC.sshHostKeys.remove]: { host: 'ssh.example.test', port: 22 },
  [IPC.connectionTransfer.openImportFile]: { format: 'auto' },
  [IPC.connectionTransfer.preview]: { text: 'mongodb://localhost:27017' },
  [IPC.connectionTransfer.apply]: { previewId: 'missing', items: [] },
  [IPC.connectionTransfer.export]: {
    connectionIds: [CONNECTION_ID],
    format: 'mongrove',
    includeCredentials: false
  },
  [IPC.explorer.listDatabases]: { connectionId: CONNECTION_ID },
  [IPC.explorer.databaseContents]: { connectionId: CONNECTION_ID, database: 'db' },
  [IPC.explorer.listIndexes]: { connectionId: CONNECTION_ID, database: 'db', collection: 'c' },
  [IPC.explorer.estimatedCount]: { connectionId: CONNECTION_ID, database: 'db', collection: 'c' },
  [IPC.schema.sample]: { connectionId: CONNECTION_ID, database: 'db', collection: 'c' },
  [IPC.schema.analyze]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    sampleSize: 10
  },
  [IPC.schema.analysisProgress]: { operationId: 'op' },
  [IPC.schema.cancelAnalysis]: { operationId: 'op' },
  [IPC.stats.database]: { connectionId: CONNECTION_ID, database: 'db' },
  [IPC.stats.collection]: { connectionId: CONNECTION_ID, database: 'db', collection: 'c' },
  [IPC.windows.current]: undefined,
  [IPC.windows.open]: {},
  [IPC.windows.tabMoved]: { sourceWindowId: 1, tabId: 't1' },
  [IPC.windows.setTitleBarColors]: { color: '#ffffff', symbolColor: '#000000', height: 47 },
  [IPC.session.load]: undefined,
  [IPC.session.save]: { tabs, activeTabId: 't1', connectionIds: [] },
  [IPC.session.recentTabs]: { connectionId: CONNECTION_ID },
  [IPC.session.addRecentTabs]: { connectionId: CONNECTION_ID, tabs, activeTabId: null },
  [IPC.session.clearRecentTabs]: { connectionId: CONNECTION_ID },
  [IPC.admin.listUsers]: undefined,
  [IPC.admin.addUser]: { sub: 'newcomer' },
  [IPC.admin.removeUser]: { sub: 'ghost' },
  [IPC.admin.listAssignments]: undefined,
  [IPC.admin.setAssignment]: {
    subject: { kind: 'user', sub: 'ghost' },
    connectionId: CONNECTION_ID,
    access: 'read'
  },
  [IPC.admin.setShellGrant]: { subject: { kind: 'user', sub: 'ghost' }, granted: false },
  [IPC.admin.listGroups]: undefined,
  [IPC.admin.unreadableSecrets]: undefined,
  [IPC.admin.saveGroup]: { id: 'newgroup', name: 'New group' },
  [IPC.admin.deleteGroup]: { id: 'ghosts' },
  [IPC.admin.setGroupMembers]: { id: 'ghosts', members: [] },
  [IPC.admin.linkProviderName]: { value: 'CN=Readers,OU=Groups', groupId: 'readers' },
  [IPC.admin.uploadFile]: { kind: 'pem', name: 'ca.pem', contentBase64: 'QUJD' },
  [IPC.admin.createLocalUser]: { sub: 'dave', name: 'Dave' },
  [IPC.admin.resetLocalPassword]: { sub: 'dave' },
  [IPC.admin.resetLocalTotp]: { sub: 'dave' },
  [IPC.admin.setLocalUserDisabled]: { sub: 'dave', disabled: true },
  [IPC.query.findNext]: { connectionId: CONNECTION_ID, operationId: 'op' },
  [IPC.query.find]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    query,
    page: 0,
    pageSize: 10
  },
  [IPC.query.count]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    query
  },
  [IPC.query.explain]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    query
  },
  [IPC.query.cancel]: { operationId: 'op' },
  [IPC.documents.insert]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    documents: [{ a: { $numberInt: '1' } }]
  },
  [IPC.documents.replace]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    replacements: [
      {
        original: { _id: { $numberInt: '1' }, a: { $numberInt: '1' } },
        document: { _id: { $numberInt: '1' }, a: { $numberInt: '2' } }
      }
    ]
  },
  [IPC.documents.delete]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    ids: [{ $numberInt: '1' }]
  },
  [IPC.documents.paste]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    documents: [{ a: { $numberInt: '1' } }],
    idMode: 'skip'
  },
  [IPC.bulk.preview]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    kind: 'delete',
    filter: '{}'
  },
  [IPC.bulk.update]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    filter: '{}',
    update: '{ $set: { a: 1 } }'
  },
  [IPC.bulk.delete]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    filter: '{}'
  },
  [IPC.bulk.cancel]: { operationId: 'op' },
  [IPC.bulk.count]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    filter: '{}'
  },
  [IPC.bulk.progress]: { operationId: 'op' },
  [IPC.bulk.backup]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    filter: '{}'
  },
  [IPC.aggregation.aggregateNext]: { connectionId: CONNECTION_ID, operationId: 'op' },
  [IPC.aggregation.aggregate]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    stages: [{ operator: '$match', body: '{}' }],
    page: 0,
    pageSize: 10
  },
  [IPC.aggregation.preview]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    stages: [],
    limit: 3
  },
  [IPC.aggregation.count]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    stages: []
  },
  [IPC.aggregation.explain]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    stages: []
  },
  [IPC.aggregation.write]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    stages: [{ operator: '$out', body: '"target"' }]
  },
  [IPC.aggregation.cancel]: { operationId: 'op' },
  [IPC.charts.read]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'op',
    source: { kind: 'find', query },
    fields: ['a'],
    limit: 10
  },
  [IPC.charts.cancel]: { operationId: 'op' },
  [IPC.databaseAdmin.createCollection]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    kind: 'collection'
  },
  [IPC.databaseAdmin.dropDatabase]: { connectionId: CONNECTION_ID, database: 'db' },
  [IPC.databaseAdmin.dropCollection]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c'
  },
  [IPC.databaseAdmin.renameCollection]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    newName: 'd'
  },
  [IPC.databaseAdmin.collectionOptions]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c'
  },
  [IPC.databaseAdmin.setValidation]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    validator: {},
    validationLevel: 'strict',
    validationAction: 'error'
  },
  [IPC.indexes.list]: { connectionId: CONNECTION_ID, database: 'db', collection: 'c' },
  [IPC.indexes.create]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    keys: { a: { $numberInt: '1' } },
    options: {}
  },
  [IPC.indexes.drop]: { connectionId: CONNECTION_ID, database: 'db', collection: 'c', name: 'a_1' },
  [IPC.indexes.setHidden]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    name: 'a_1',
    hidden: true
  },
  [IPC.indexes.cancelBuild]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    indexes: ['a_1']
  },
  [IPC.users.list]: { connectionId: CONNECTION_ID, database: null },
  [IPC.users.get]: { connectionId: CONNECTION_ID, database: 'admin', user: 'u' },
  [IPC.users.create]: {
    connectionId: CONNECTION_ID,
    database: 'admin',
    user: 'u',
    password: 'p',
    roles: []
  },
  [IPC.users.update]: { connectionId: CONNECTION_ID, database: 'admin', user: 'u', password: 'p' },
  [IPC.users.grantRoles]: {
    connectionId: CONNECTION_ID,
    database: 'admin',
    user: 'u',
    roles: [{ role: 'read', db: 'db' }]
  },
  [IPC.users.revokeRoles]: {
    connectionId: CONNECTION_ID,
    database: 'admin',
    user: 'u',
    roles: [{ role: 'read', db: 'db' }]
  },
  [IPC.users.drop]: { connectionId: CONNECTION_ID, database: 'admin', user: 'u' },
  [IPC.users.listRoles]: { connectionId: CONNECTION_ID, database: 'db', showBuiltin: true },
  [IPC.users.getRole]: { connectionId: CONNECTION_ID, database: 'db', role: 'r' },
  [IPC.users.createRole]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    role: 'r',
    privileges: [{ resource: { db: 'db', collection: '' }, actions: ['find'] }],
    roles: []
  },
  [IPC.users.updateRole]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    role: 'r',
    privileges: [],
    roles: []
  },
  [IPC.users.dropRole]: { connectionId: CONNECTION_ID, database: 'db', role: 'r' },
  [IPC.mcp.status]: undefined,
  [IPC.mcp.listTokens]: undefined,
  [IPC.mcp.createToken]: { name: 'Laptop', expiresInDays: 30, connectionIds: null, readOnly: true },
  [IPC.mcp.revokeToken]: { id: 'missing' },
  [IPC.mcp.listGrants]: undefined,
  [IPC.mcp.revokeGrant]: { id: 'missing' },
  [IPC.mcp.answerConfirmation]: { id: 'missing', decision: 'deny', trust: false },
  [IPC.mcp.setEnabled]: { enabled: false },
  [IPC.mcp.setConnectionSettings]: {
    connectionId: CONNECTION_ID,
    settings: { level: 'read', databases: { mode: 'selected', names: ['db'] }, confirmWrites: true }
  },
  [IPC.mcp.connectionDatabases]: { connectionId: CONNECTION_ID },
  [IPC.mcp.listAllCredentials]: undefined,
  [IPC.mcp.adminRevoke]: { kind: 'token', id: 'missing' },
  [IPC.mcp.listActivity]: { limit: 10 },
  [IPC.mcp.desktopStatus]: undefined,
  [IPC.mcp.desktopUpdate]: { paused: false },
  [IPC.mcp.revealToken]: undefined,
  [IPC.mcp.rotateToken]: undefined,
  [IPC.mcp.revokeClient]: { name: 'client' },
  [IPC.mcp.answerClientApproval]: { id: 'missing', allow: false },
  [IPC.mcp.pendingPrompts]: undefined,
  [IPC.shell.start]: { connectionId: CONNECTION_ID, database: 'db', locked: false },
  [IPC.shell.evaluate]: { sessionId: 'missing', runId: 'r', code: '1' },
  [IPC.shell.complete]: { sessionId: 'missing', code: 'db.' },
  [IPC.shell.setLocked]: { sessionId: 'missing', locked: true },
  [IPC.shell.interrupt]: { sessionId: 'missing' },
  [IPC.shell.restart]: { sessionId: 'missing' },
  [IPC.shell.close]: { sessionId: 'missing' },
  [IPC.serverStatus.overview]: { connectionId: CONNECTION_ID },
  [IPC.serverStatus.raw]: { connectionId: CONNECTION_ID },
  [IPC.serverStatus.currentOp]: { connectionId: CONNECTION_ID, includeIdle: false },
  [IPC.serverStatus.killOp]: { connectionId: CONNECTION_ID, opid: { $numberInt: '999999' } },
  [IPC.profiler.status]: { connectionId: CONNECTION_ID, database: 'db' },
  [IPC.profiler.setLevel]: { connectionId: CONNECTION_ID, database: 'db', level: 0, slowms: 100 },
  [IPC.profiler.slowQueries]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    sort: 'millis',
    limit: 10
  },
  [IPC.importExport.export]: { ...exportPreview, target: { kind: 'download' } },
  [IPC.importExport.previewExport]: exportPreview,
  [IPC.importExport.import]: {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    file: { kind: 'upload', id: 'missing' },
    format: 'json',
    options: { ...DEFAULT_IMPORT_OPTIONS, upsertKeys: ['_id'] }
  },
  [IPC.importExport.previewImport]: {
    file: { kind: 'upload', id: 'missing' },
    format: 'json',
    options: { delimiter: 'auto', header: true, types: 'infer', ignoreEmpty: true }
  },
  [IPC.jobs.list]: undefined,
  [IPC.jobs.cancel]: { jobId: 'missing' },
  [IPC.jobs.dismiss]: { jobId: 'missing' },
  [IPC.gridfs.list]: {
    ...bucket,
    filter: gridFsFilter,
    sort: { field: 'uploadDate', direction: -1 },
    page: 0,
    pageSize: 10
  },
  [IPC.gridfs.count]: { ...bucket, filter: gridFsFilter },
  [IPC.gridfs.stats]: bucket,
  [IPC.gridfs.previewText]: { ...bucket, fileId: { $numberInt: '1' } },
  [IPC.gridfs.createLink]: { ...bucket, fileId: { $numberInt: '1' }, purpose: 'media' },
  [IPC.gridfs.delete]: { ...bucket, fileIds: [{ $numberInt: '1' }] },
  [IPC.gridfs.rename]: { ...bucket, fileId: { $numberInt: '1' }, filename: 'b.txt' },
  [IPC.gridfs.download]: { ...bucket, transferId: 't', fileIds: [{ $numberInt: '1' }] },
  [IPC.gridfs.upload]: { ...bucket, transferId: 't' },
  [IPC.gridfs.cancelTransfer]: { transferId: 't' },
  [IPC.gridfs.createUploadLink]: { ...bucket, filename: 'a.txt', contentType: '', size: 1 },
  [IPC.updates.status]: undefined,
  [IPC.updates.check]: undefined,
  [IPC.updates.skip]: { version: '1.2.3' }
}

/**
 * `groupRead` reads only through a group (the `groups` claim of their sign-in);
 * `groupAdmin` is an admin only through `MONGROVE_ADMIN_GROUPS`.
 */
type Role =
  | 'anonymous'
  | 'noAccess'
  | 'read'
  | 'readwrite'
  | 'groupRead'
  | 'shellRead'
  | 'groupAdmin'
  | 'admin'
const ROLES: Role[] = [
  'anonymous',
  'noAccess',
  'read',
  'readwrite',
  'groupRead',
  'shellRead',
  'groupAdmin',
  'admin'
]
const USERS: Record<Exclude<Role, 'anonymous'>, CurrentUser> = {
  noAccess: { sub: 'dave', name: 'Dave', isAdmin: false },
  read: { sub: 'bob', name: 'Bob', isAdmin: false },
  readwrite: { sub: 'carol', name: 'Carol', isAdmin: false },
  groupRead: { sub: 'erin', name: 'Erin', isAdmin: false, groups: ['readers'] },
  shellRead: { sub: 'gina', name: 'Gina', isAdmin: false, groups: ['shellers'] },
  groupAdmin: { sub: 'frank', name: 'Frank', isAdmin: false, groups: ['ops'] },
  admin: ALICE
}
const ACCESS: Record<Role, AccessLevel | null> = {
  anonymous: null,
  noAccess: null,
  read: 'read',
  readwrite: 'readwrite',
  groupRead: 'read',
  shellRead: 'read',
  groupAdmin: 'readwrite',
  admin: 'readwrite'
}
const isAdminRole = (role: Role): boolean => role === 'admin' || role === 'groupAdmin'
/** `shellRead` has SmartShell through its group; admins always have it. */
const hasShell = (role: Role): boolean => isAdminRole(role) || role === 'shellRead'

/** The auth error a role must get from a policy, or null when the call is allowed. */
function expectedDenial(policy: ChannelPolicy, role: Role): string | null {
  if (policy === 'public') return null
  if (role === 'anonymous') return AUTH_ERROR_CODES.unauthenticated
  if (policy === 'user') return null
  if (policy === 'denied') return AUTH_ERROR_CODES.forbidden
  if (policy === 'admin') return isAdminRole(role) ? null : AUTH_ERROR_CODES.forbidden
  if (policy === 'shell') return hasShell(role) ? null : AUTH_ERROR_CODES.forbidden
  if (policy.shell && !hasShell(role)) return AUTH_ERROR_CODES.forbidden
  if (policy.adminOnly && !isAdminRole(role)) return AUTH_ERROR_CODES.forbidden
  const access = ACCESS[role]
  if (access === null) return AUTH_ERROR_CODES.forbidden
  if (policy.connection === 'write' && access === 'read') return AUTH_ERROR_CODES.readOnlyAccess
  return null
}

describe('CHANNEL_POLICY', () => {
  it('has exactly one policy per invoke channel', () => {
    expect(Object.keys(CHANNEL_POLICY).sort()).toEqual(allInvokeChannels().sort())
  })

  it('keeps management, admin and file dialogs away from normal users', () => {
    for (const channel of [
      IPC.connections.save,
      IPC.connections.delete,
      IPC.connections.duplicate,
      IPC.connections.test,
      ...Object.values(IPC.admin),
      IPC.mcp.setEnabled,
      IPC.mcp.setConnectionSettings,
      IPC.mcp.connectionDatabases,
      IPC.mcp.listAllCredentials,
      IPC.mcp.adminRevoke,
      IPC.mcp.listActivity
    ]) {
      expect(CHANNEL_POLICY[channel], channel).toBe('admin')
    }
    expect(CHANNEL_POLICY[IPC.admin.linkProviderName]).toBe('admin')
    expect(CHANNEL_POLICY[IPC.dialog.openFile]).toBe('denied')
    // Connection import and export: admins only; no native dialog in server mode.
    expect(CHANNEL_POLICY[IPC.connectionTransfer.preview]).toBe('admin')
    expect(CHANNEL_POLICY[IPC.connectionTransfer.apply]).toBe('admin')
    expect(CHANNEL_POLICY[IPC.connectionTransfer.export]).toBe('admin')
    expect(CHANNEL_POLICY[IPC.connectionTransfer.openImportFile]).toBe('denied')
    for (const channel of [
      IPC.connections.connect,
      ...Object.values(IPC.explorer),
      IPC.query.find,
      IPC.query.count,
      IPC.query.explain
    ]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
    }
  })

  it('needs write access for the documents channels', () => {
    for (const channel of Object.values(IPC.documents)) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('write')
    }
  })

  it('needs write access for the bulk changes (cancel, progress: the user own operations)', () => {
    for (const channel of [
      IPC.bulk.preview,
      IPC.bulk.update,
      IPC.bulk.delete,
      IPC.bulk.count,
      IPC.bulk.backup
    ]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('write')
    }
    expect(CHANNEL_POLICY[IPC.bulk.cancel]).toBe('user')
    expect(CHANNEL_POLICY[IPC.bulk.progress]).toBe('user')
  })

  it('needs read access for aggregation, write access for $out / $merge runs', () => {
    for (const channel of [
      IPC.aggregation.aggregate,
      IPC.aggregation.preview,
      IPC.aggregation.count,
      IPC.aggregation.explain
    ]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
    }
    const write = CHANNEL_POLICY[IPC.aggregation.write]
    expect(isConnectionPolicy(write) && write.connection).toBe('write')
    expect(CHANNEL_POLICY[IPC.aggregation.cancel]).toBe('user')
  })

  it('needs read access for statistics and schema analysis', () => {
    for (const channel of [IPC.schema.analyze, IPC.stats.database, IPC.stats.collection]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
    }
    expect(CHANNEL_POLICY[IPC.schema.analysisProgress]).toBe('user')
    expect(CHANNEL_POLICY[IPC.schema.cancelAnalysis]).toBe('user')
  })

  it('needs the same read access as query:find for chart reads', () => {
    const policy = CHANNEL_POLICY[IPC.charts.read]
    expect(isConnectionPolicy(policy) && policy.connection).toBe('read')
    expect(CHANNEL_POLICY[IPC.charts.cancel]).toBe('user')
  })

  it('needs write access for database and collection changes', () => {
    for (const channel of Object.values(IPC.databaseAdmin)) {
      const policy = CHANNEL_POLICY[channel]
      const expected = channel === IPC.databaseAdmin.collectionOptions ? 'read' : 'write'
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe(expected)
    }
  })
})

describe('import / export channels', () => {
  it('export needs read access, import write access; jobs are per user', () => {
    for (const channel of [IPC.importExport.export, IPC.importExport.previewExport]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
    }
    const importPolicy = CHANNEL_POLICY[IPC.importExport.import]
    expect(isConnectionPolicy(importPolicy) && importPolicy.connection).toBe('write')
    for (const channel of [IPC.importExport.previewImport, ...Object.values(IPC.jobs)]) {
      expect(CHANNEL_POLICY[channel], channel).toBe('user')
    }
    expect(CHANNEL_POLICY[IPC.dialog.saveFile]).toBe('denied')
    expect(CHANNEL_POLICY[IPC.dialog.openDirectory]).toBe('denied')
  })
})

describe('shell channels', () => {
  it('need the SmartShell permission; starting also needs read access to the connection', () => {
    const start = CHANNEL_POLICY[IPC.shell.start]
    expect(isConnectionPolicy(start) && start.connection).toBe('read')
    expect(isConnectionPolicy(start) && start.shell).toBe(true)
    for (const channel of Object.values(IPC.shell)) {
      if (channel === IPC.shell.start) continue
      expect(CHANNEL_POLICY[channel], channel).toBe('shell')
    }
  })

  it('refuses shell:start without the permission, even with write access', () => {
    const start = CHANNEL_POLICY[IPC.shell.start]
    const request = { connectionId: CONNECTION_ID, database: 'db', locked: false }
    const lookup = (): AccessLevel | null => 'readwrite'
    expect(() => authorize(start, USERS.readwrite, request, lookup)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.forbidden })
    )
    expect(() => authorize(start, USERS.admin, request, lookup)).not.toThrow()
    // From the user record by default, or from the lookup the server passes.
    const granted: CurrentUser = { ...USERS.readwrite, canUseShell: true }
    expect(() => authorize(start, granted, request, lookup)).not.toThrow()
    expect(() => authorize(start, granted, request, lookup, () => false)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.forbidden })
    )
    expect(() => authorize(start, USERS.readwrite, request, lookup, () => true)).not.toThrow()
    // The permission does not replace access to the connection.
    expect(() => authorize(start, USERS.admin, request, () => null)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.forbidden })
    )
    expect(() => authorize(start, granted, request, () => null)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.forbidden })
    )
  })

  it('the session channels need the permission only', () => {
    const close = CHANNEL_POLICY[IPC.shell.close]
    const request = { sessionId: 'x' }
    const none = (): AccessLevel | null => null
    expect(() => authorize(close, USERS.read, request, none)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.forbidden })
    )
    expect(() => authorize(close, USERS.read, request, none, () => true)).not.toThrow()
    expect(() => authorize(close, null, request, none, () => true)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.unauthenticated })
    )
  })
})

describe('server status and profiler channels', () => {
  it('needs read access to view, write access to kill and change the profiler', () => {
    for (const channel of [
      IPC.serverStatus.overview,
      IPC.serverStatus.raw,
      IPC.serverStatus.currentOp,
      IPC.profiler.status,
      IPC.profiler.slowQueries
    ]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
    }
    for (const channel of [IPC.serverStatus.killOp, IPC.profiler.setLevel]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('write')
    }
  })
})

describe('indexes channels', () => {
  it('needs read access to list and write access to change indexes', () => {
    const list = CHANNEL_POLICY[IPC.indexes.list]
    expect(isConnectionPolicy(list) && list.connection).toBe('read')
    for (const channel of [
      IPC.indexes.create,
      IPC.indexes.drop,
      IPC.indexes.setHidden,
      IPC.indexes.cancelBuild
    ]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('write')
    }
  })
})

describe('users channels', () => {
  const reads: InvokeChannel[] = [
    IPC.users.list,
    IPC.users.get,
    IPC.users.listRoles,
    IPC.users.getRole
  ]

  it('needs read access to list and show users and roles', () => {
    for (const channel of reads) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
      expect(isConnectionPolicy(policy) && policy.adminOnly, channel).toBeUndefined()
    }
  })

  it('needs write access and global admin for every change', () => {
    for (const channel of Object.values(IPC.users)) {
      if (reads.includes(channel)) continue
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('write')
      expect(isConnectionPolicy(policy) && policy.adminOnly, channel).toBe(true)
    }
  })

  it('refuses users:create to a non-admin with write access', () => {
    const policy = CHANNEL_POLICY[IPC.users.create]
    const request = {
      connectionId: CONNECTION_ID,
      database: 'admin',
      user: 'u',
      password: 'p',
      roles: []
    }
    const lookup = (): AccessLevel | null => 'readwrite'
    expect(() => authorize(policy, USERS.readwrite, request, lookup)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.forbidden })
    )
    expect(() => authorize(policy, USERS.admin, request, lookup)).not.toThrow()
  })
})

describe('gridfs channels', () => {
  it('needs read access to list, preview and stream, write access to change files', () => {
    for (const channel of [
      IPC.gridfs.list,
      IPC.gridfs.count,
      IPC.gridfs.stats,
      IPC.gridfs.previewText,
      IPC.gridfs.createLink
    ]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('read')
    }
    for (const channel of [IPC.gridfs.delete, IPC.gridfs.rename, IPC.gridfs.createUploadLink]) {
      const policy = CHANNEL_POLICY[channel]
      expect(isConnectionPolicy(policy) && policy.connection, channel).toBe('write')
    }
  })

  it('denies the desktop-only native-dialog transfers', () => {
    for (const channel of [IPC.gridfs.download, IPC.gridfs.upload, IPC.gridfs.cancelTransfer]) {
      expect(CHANNEL_POLICY[channel], channel).toBe('denied')
    }
  })
})

describe('desktop window chrome channels', () => {
  it('denies the title bar colours and the application menu (the browser has its own)', () => {
    for (const channel of [IPC.windows.setTitleBarColors]) {
      expect(CHANNEL_POLICY[channel], channel).toBe('denied')
    }
  })
})

describe('updates channels', () => {
  it('denies the desktop-only update check (the server never contacts GitHub for users)', () => {
    for (const channel of [IPC.updates.status, IPC.updates.check, IPC.updates.skip]) {
      expect(CHANNEL_POLICY[channel], channel).toBe('denied')
    }
  })
})

describe('server-side JavaScript (features/server-mode.md, "Authorization")', () => {
  const find = CHANNEL_POLICY[IPC.query.find]
  const findWith = (filter: string): InvokeRequest<typeof IPC.query.find> => ({
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    operationId: 'o',
    page: 0,
    pageSize: 10,
    query: { ...query, filter }
  })
  const read = (): AccessLevel | null => 'read'
  const readwrite = (): AccessLevel | null => 'readwrite'

  it('refuses $where, $function and $accumulator to read-only users', () => {
    for (const filter of [
      "{ $where: 'sleep(100000) || true' }",
      '{ $expr: { $function: { body: "x", args: [], lang: "js" } } }',
      '{ "\\u0024where": "1" }',
      "{ '\\x24where': '1' }",
      "{ '\\u{24}accumulator': 1 }"
    ]) {
      expect(() => authorize(find, USERS.read, findWith(filter), read), filter).toThrow(
        expect.objectContaining({ code: AUTH_ERROR_CODES.serverJavaScript })
      )
      // Users who may write keep them.
      expect(() => authorize(find, USERS.readwrite, findWith(filter), readwrite)).not.toThrow()
    }
    expect(() =>
      authorize(find, USERS.read, findWith('{ name: "$whereabouts" }'), read)
    ).not.toThrow()
    const aggregate = CHANNEL_POLICY[IPC.aggregation.aggregate]
    const request: InvokeRequest<typeof IPC.aggregation.aggregate> = {
      connectionId: CONNECTION_ID,
      database: 'db',
      collection: 'c',
      operationId: 'o',
      page: 0,
      pageSize: 10,
      stages: [{ operator: '$group', body: '{ _id: 1, x: { $accumulator: {} } }' }]
    }
    expect(() => authorize(aggregate, USERS.read, request, read)).toThrow(
      expect.objectContaining({ code: AUTH_ERROR_CODES.serverJavaScript })
    )
  })

  it('finds operators in keys and nested values', () => {
    expect(containsServerJavaScript({ a: [{ b: { $where: 1 } }] })).toBe(true)
    expect(containsServerJavaScript({ a: ['$function'] })).toBe(true)
    expect(containsServerJavaScript({ a: ['$functions', 'where'] })).toBe(false)
  })
})

describe('authorize (write policy of documents:replace)', () => {
  const write = CHANNEL_POLICY[IPC.documents.replace]
  const request = {
    connectionId: CONNECTION_ID,
    database: 'db',
    collection: 'c',
    replacements: []
  }
  const lookup = (user: CurrentUser): AccessLevel | null => {
    const role = (Object.keys(USERS) as Exclude<Role, 'anonymous'>[]).find(
      (r) => USERS[r].sub === user.sub
    )
    return role ? ACCESS[role] : null
  }

  it.each(ROLES)('%s', (role) => {
    const user = role === 'anonymous' ? null : USERS[role]
    const expected = expectedDenial(write, role)
    let code: string | null = null
    try {
      authorize(write, user, request, lookup)
    } catch (error) {
      code = (error as IpcRequestError).code
    }
    expect(code).toBe(expected)
  })
})

describe('policy matrix through the ServerRegistrar', () => {
  let test: TestApp
  let mongo: MongoMemoryServer

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    mongoPort = Number(new URL(mongo.getUri()).port)
    test = await createTestApp({ adminGroups: new Set(['ops']) })
    const { app } = test
    await app.connections.store.save(connectionConfig(CONNECTION_ID, mongoPort))
    for (const user of Object.values(USERS)) await app.access.recordSignIn(user)
    await app.access.setAssignment('bob', CONNECTION_ID, 'read')
    await app.access.setAssignment('carol', CONNECTION_ID, 'readwrite')
    await app.access.saveGroup({ id: 'readers', name: 'Readers' })
    await app.access.setAssignment({ kind: 'group', id: 'readers' }, CONNECTION_ID, 'read')
    await app.access.saveGroup({ id: 'shellers', name: 'Shell users' })
    await app.access.setAssignment({ kind: 'group', id: 'shellers' }, CONNECTION_ID, 'read')
    await app.access.setShellGrant({ kind: 'group', id: 'shellers' }, true)
  })

  afterAll(async () => {
    await test.cleanup()
    await mongo.stop()
  })

  it('registers a handler for every channel', () => {
    expect(test.app.registrar.channels().sort()).toEqual(allInvokeChannels().sort())
  })

  const cases = allInvokeChannels().flatMap((channel) =>
    ROLES.map((role) => [channel, role] as const)
  )

  it.each(cases)('%s as %s', async (channel, role) => {
    const { app } = test
    let context: InvokeUserContext | null = null
    if (role !== 'anonymous') {
      // As the HTTP sign-in does: admin status and groups come from the access store.
      const user = app.userFor(USERS[role])
      const session = await app.sessions.create(user, USERS[role].groups ?? [])
      context = { user: session.user, sessionId: session.id, socketId: 0 }
    }
    const result = await app.registrar.invoke(channel, REQUESTS[channel], context)
    const expected = expectedDenial(CHANNEL_POLICY[channel], role)
    if (expected !== null) {
      expect(result).toMatchObject({ ok: false, error: { code: expected } })
    } else if (!result.ok) {
      // Allowed: it may still fail (not connected, unknown id…), but never for auth reasons.
      expect(result.error.code).not.toMatch(/^errors:auth\./)
    }
  })

  it('refuses unknown channels and prototype keys', async () => {
    const context = { user: ALICE, sessionId: 'x', socketId: 0 }
    for (const channel of ['nope:nope', '__proto__', 'constructor', 'toString']) {
      expect(await test.app.registrar.invoke(channel, undefined, context)).toMatchObject({
        ok: false,
        error: { code: 'errors:ipc.invalidRequest' }
      })
    }
  })
})
