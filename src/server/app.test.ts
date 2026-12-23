import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { IPC, IPC_EVENTS } from '@shared/ipc-contract'
import type { AdminGroup, Assignment, CurrentUser, KnownUser } from '@shared/types/auth'
import type { ConnectionStatus, SavedConnection } from '@shared/types/connection'
import type { InsertDocumentsResponse } from '@shared/types/documents'
import type { FindResponse } from '@shared/types/query'
import type { Settings } from '@shared/types/settings'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createServerApp } from './app'
import {
  ALICE,
  BOB,
  CAROL,
  connectionConfig,
  createTestApp,
  eventually,
  signIn,
  testConfig,
  type TestApp,
  type TestClient
} from './test-support'

const SECRET = 'Sup3r-Secret-P4ssw0rd'
const SSH_SECRET = 'ssh-Passphrase-Secret'
let mongo: MongoMemoryServer
let port: number

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  port = Number(new URL(mongo.getUri()).port)
  const client = await MongoClient.connect(mongo.getUri())
  await client
    .db('shop')
    .collection('orders')
    .insertMany([
      { n: 1, item: 'apple' },
      { n: 2, item: 'pear' }
    ])
  await client.close()
})

afterAll(async () => {
  await mongo.stop()
})

const findRequest = (connectionId: string, operationId = 'op-1', filter = '{}'): unknown => ({
  connectionId,
  database: 'shop',
  collection: 'orders',
  operationId,
  query: { filter, projection: '', sort: '', skip: 0, limit: 0 },
  page: 0,
  pageSize: 50
})

let test: TestApp
let alice: TestClient
let bob: TestClient
let carol: TestClient

beforeEach(async () => {
  test = await createTestApp({}, { idleCloseMs: 100 })
  alice = await signIn(test.app, ALICE)
  bob = await signIn(test.app, BOB)
  carol = await signIn(test.app, CAROL)
  // c1 has a password (no auth on the test server: it is simply never used).
  await alice.call(IPC.connections.save, {
    config: connectionConfig('c1', port, {
      name: 'Orders',
      kind: 'uri',
      uri: `mongodb://reader@127.0.0.1:${port}/`,
      auth: { mechanism: 'none', username: 'reader' }
    }),
    secrets: { password: SECRET, sshPassphrase: SSH_SECRET }
  })
  await alice.call(IPC.connections.save, {
    config: connectionConfig('c2', port, { name: 'Other' }),
    secrets: {}
  })
  await alice.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'c1', access: 'read' })
  await alice.call(IPC.admin.setAssignment, {
    sub: 'carol',
    connectionId: 'c1',
    access: 'readwrite'
  })
})

afterEach(async () => {
  await test.cleanup()
})

describe('connections in server mode', () => {
  it('lists only assigned connections, with access and without credentials', async () => {
    const forBob = await bob.call<SavedConnection[]>(IPC.connections.list)
    expect(forBob.map((c) => [c.config.id, c.access])).toEqual([['c1', 'read']])
    const view = forBob[0]
    expect(view?.config.auth.username).toBeUndefined()
    expect(view?.config.uri).toBe(`mongodb://127.0.0.1:${port}/`)
    expect(Object.values(view?.secrets ?? {})).toEqual([false, false, false, false, false])

    const forAlice = await alice.call<SavedConnection[]>(IPC.connections.list)
    expect(forAlice.map((c) => [c.config.id, c.access])).toEqual([
      ['c1', 'readwrite'],
      ['c2', 'readwrite']
    ])
    // The password is dropped: mechanism "none" does not use it (features/auth-mechanisms.md).
    expect(forAlice[0]?.secrets.password).toBe(false)
    expect(forAlice[0]?.secrets.sshPassphrase).toBe(true)

    const dave = await signIn(test.app, { sub: 'dave', name: 'Dave', isAdmin: false })
    expect(await dave.call(IPC.connections.list)).toEqual([])
  })

  it('reports secrets saved with another encryption key, to admins only', async () => {
    expect(await alice.call(IPC.admin.unreadableSecrets)).toEqual([])
    const logged: string[] = []
    // The same data folder with a new key, as after a lost MONGROVE_SECRET_KEY.
    const restarted = await createServerApp(testConfig(test.dir), {
      log: (message) => logged.push(message)
    })
    try {
      expect(logged.join()).toContain('the stored passwords of 1 connection(s) cannot be decrypted')
      const admin = await signIn(restarted, ALICE)
      expect(await admin.call(IPC.admin.unreadableSecrets)).toEqual([
        { connectionId: 'c1', name: 'Orders' }
      ])
      const reader = await signIn(restarted, BOB)
      expect(await reader.invoke(IPC.admin.unreadableSecrets)).toMatchObject({ ok: false })
    } finally {
      await restarted.close()
    }
  })

  it('never sends a secret, in any response or event, to anybody', async () => {
    const responses: unknown[] = []
    for (const client of [alice, bob, carol]) {
      responses.push(await client.invoke(IPC.connections.list))
      responses.push(await client.invoke(IPC.connections.connect, { connectionId: 'c1' }))
      responses.push(await client.invoke(IPC.connections.statuses))
      responses.push(await client.invoke(IPC.query.find, findRequest('c1')))
      responses.push(await client.invoke(IPC.app.getInfo))
      responses.push(await client.invoke(IPC.admin.listUsers))
      responses.push(await client.invoke(IPC.admin.listAssignments))
    }
    responses.push(await alice.invoke(IPC.connections.duplicate, { connectionId: 'c1' }))
    responses.push(
      await alice.invoke(IPC.connections.test, {
        config: connectionConfig('c1', port),
        secrets: {}
      })
    )
    const everything = JSON.stringify([
      responses,
      alice.socket.frames,
      bob.socket.frames,
      carol.socket.frames
    ])
    expect(everything).not.toContain(SECRET)
    expect(everything).not.toContain(SSH_SECRET)
  })

  it('shares one client while "connected" is per user', async () => {
    const status = await bob.call<ConnectionStatus>(IPC.connections.connect, { connectionId: 'c1' })
    expect(status.state).toBe('connected')
    // Carol has access but did not connect: no status for her, and no client either.
    expect(await carol.call(IPC.connections.statuses)).toEqual([])
    expect(await carol.invoke(IPC.query.find, findRequest('c1'))).toMatchObject({
      ok: false,
      error: { code: 'errors:connection.notConnected' }
    })
    expect(carol.socket.events(IPC_EVENTS.connections.status)).toEqual([])
    expect(bob.socket.events(IPC_EVENTS.connections.status)).toContainEqual(
      expect.objectContaining({ connectionId: 'c1', state: 'connected' })
    )

    const found = await bob.call<FindResponse>(IPC.query.find, findRequest('c1'))
    expect(found.hasMore).toBe(false)
    expect(JSON.stringify(found.documents)).toContain('apple')

    await carol.call(IPC.connections.connect, { connectionId: 'c1' })
    expect(test.app.shared.usersOf('c1').sort()).toEqual(['bob', 'carol'])
    await bob.call(IPC.connections.disconnect, { connectionId: 'c1' })
    expect(bob.socket.events(IPC_EVENTS.connections.status).at(-1)).toEqual({
      connectionId: 'c1',
      state: 'disconnected'
    })
    // Still open for Carol.
    await carol.call(IPC.query.find, findRequest('c1'))
    expect(test.app.connections.manager.status('c1').state).toBe('connected')

    // The shared client closes once its last user leaves (after idleCloseMs).
    await carol.call(IPC.connections.disconnect, { connectionId: 'c1' })
    await eventually(() =>
      expect(test.app.connections.manager.status('c1').state).toBe('disconnected')
    )
  })

  it('lets only read & write users change documents', async () => {
    await bob.call(IPC.connections.connect, { connectionId: 'c1' })
    await carol.call(IPC.connections.connect, { connectionId: 'c1' })
    const ref = { connectionId: 'c1', database: 'shop', collection: 'edits' }
    const id = { $numberInt: '7' }
    expect(
      await bob.invoke(IPC.documents.replace, {
        ...ref,
        replacements: [{ original: { _id: id }, document: { _id: id, n: { $numberInt: '1' } } }]
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:auth.readOnlyAccess' } })

    const inserted = await carol.call<InsertDocumentsResponse>(IPC.documents.insert, {
      ...ref,
      documents: [{ _id: id, n: { $numberLong: '20117' } }]
    })
    expect(inserted.insertedIds).toEqual([id])
  })

  it('revokes access live', async () => {
    await bob.call(IPC.connections.connect, { connectionId: 'c1' })
    await bob.call(IPC.query.find, findRequest('c1'))
    bob.socket.frames.length = 0
    carol.socket.frames.length = 0

    await alice.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'c1', access: null })

    expect(bob.socket.events(IPC_EVENTS.connections.status)).toEqual([
      { connectionId: 'c1', state: 'disconnected', reason: 'accessRevoked' }
    ])
    expect(bob.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    // The new list arrives before the disconnect, so the tabs stay open with the
    // "no access" state instead of closing.
    expect(eventOrder(bob)).toEqual([
      IPC_EVENTS.connections.changed,
      IPC_EVENTS.connections.status,
      IPC_EVENTS.access.changed
    ])
    // (lastConnectedAt, recorded in the background, may also announce the list.)
    expect(bob.socket.events(IPC_EVENTS.connections.changed).at(-1)).toEqual([])
    expect(carol.socket.events(IPC_EVENTS.access.changed)).toEqual([])
    expect(test.app.shared.usersOf('c1')).toEqual([])
    expect(await bob.invoke(IPC.query.find, findRequest('c1'))).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    expect(await bob.invoke(IPC.connections.connect, { connectionId: 'c1' })).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
  })

  it('deleting a connection disconnects its users and drops its assignments', async () => {
    await bob.call(IPC.connections.connect, { connectionId: 'c1' })
    bob.socket.frames.length = 0
    await alice.call(IPC.connections.delete, { connectionId: 'c1' })
    expect(bob.socket.events(IPC_EVENTS.connections.status).at(-1)).toEqual({
      connectionId: 'c1',
      state: 'disconnected'
    })
    expect(bob.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    expect(await alice.call<Assignment[]>(IPC.admin.listAssignments)).toEqual([])
    expect(await bob.call(IPC.connections.list)).toEqual([])
  })

  it('cancels only the caller session’s own operations', async () => {
    await carol.call(IPC.connections.connect, { connectionId: 'c1' })
    await bob.call(IPC.connections.connect, { connectionId: 'c1' })
    // A slow find (server-side sleep per document).
    const slow = carol.invoke(
      IPC.query.find,
      findRequest('c1', 'slow-op', '{ $where: "sleep(400) || true" }')
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(await bob.call(IPC.query.cancel, { operationId: 'slow-op' })).toBeUndefined()
    expect(await slow).toMatchObject({ ok: true })

    const again = carol.invoke(
      IPC.query.find,
      findRequest('c1', 'slow-op-2', '{ $where: "sleep(400) || true" }')
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    await carol.call(IPC.query.cancel, { operationId: 'slow-op-2' })
    expect(await again).toMatchObject({ ok: false, error: { code: 'errors:query.cancelled' } })
  })

  it('revoking access cancels the user’s running aggregations, chart reads and analyses', async () => {
    await carol.call(IPC.connections.connect, { connectionId: 'c1' })
    const ref = { connectionId: 'c1', database: 'shop', collection: 'orders' }
    // $where is refused in $match: a JavaScript $function that sleeps per document.
    const slowStage = {
      operator: '$match',
      body: '{ $expr: { $function: { body: "function() { sleep(3000); return true }", args: [], lang: "js" } } }'
    }
    const aggregation = carol.invoke(IPC.aggregation.aggregate, {
      ...ref,
      operationId: 'agg-1',
      stages: [slowStage],
      page: 0,
      pageSize: 10
    })
    const chart = carol.invoke(IPC.charts.read, {
      ...ref,
      operationId: 'chart-1',
      source: { kind: 'aggregate', stages: [slowStage] },
      limit: 10
    })
    await new Promise((resolve) => setTimeout(resolve, 200))
    const started = Date.now()
    await alice.call(IPC.admin.setAssignment, { sub: 'carol', connectionId: 'c1', access: null })
    expect(await aggregation).toMatchObject({
      ok: false,
      error: { code: 'errors:query.cancelled' }
    })
    expect(await chart).toMatchObject({ ok: false })
    expect(Date.now() - started).toBeLessThan(2500)
  })

  it('refuses server-side JavaScript to read-only users only', async () => {
    await bob.call(IPC.connections.connect, { connectionId: 'c1' })
    await carol.call(IPC.connections.connect, { connectionId: 'c1' })
    const filter = '{ $where: "true" }'
    expect(await bob.invoke(IPC.query.find, findRequest('c1', 'js-1', filter))).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.serverJavaScript' }
    })
    expect(await carol.invoke(IPC.query.find, findRequest('c1', 'js-2', filter))).toMatchObject({
      ok: true
    })
  })

  it('refuses the OIDC browser sign-in, which is desktop only', async () => {
    const request = {
      config: connectionConfig('c4', port, {
        auth: { mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } }
      }),
      secrets: {}
    }
    for (const channel of [IPC.connections.save, IPC.connections.test]) {
      expect(await alice.invoke(channel, request)).toMatchObject({
        ok: false,
        error: { code: 'errors:connection.oidcBrowserUnavailable' }
      })
    }
    const workload = {
      config: connectionConfig('c4', port, {
        auth: { mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'k8s' } }
      }),
      secrets: {}
    }
    expect(await alice.invoke(IPC.connections.save, workload)).toMatchObject({ ok: true })
  })

  it('requires uploaded files instead of server paths', async () => {
    const tls = (caFile: string): unknown => ({
      config: connectionConfig('c3', port, {
        tls: {
          enabled: true,
          caFile,
          allowInvalidCertificates: false,
          allowInvalidHostnames: false
        }
      }),
      secrets: {}
    })
    expect(await alice.invoke(IPC.connections.save, tls('/etc/passwd'))).toMatchObject({
      ok: false,
      error: { code: 'errors:ipc.invalidRequest' }
    })
    expect(
      await alice.invoke(IPC.connections.save, tls('upload:00000000-0000-0000-0000-000000000000'))
    ).toMatchObject({ ok: false, error: { code: 'errors:ipc.invalidRequest' } })
    const { ref } = await alice.call<{ ref: string }>(IPC.admin.uploadFile, {
      kind: 'pem',
      name: 'ca.pem',
      contentBase64: Buffer.from('-----BEGIN CERTIFICATE-----\n').toString('base64')
    })
    expect(await alice.invoke(IPC.connections.save, tls(ref))).toMatchObject({ ok: true })
    expect(
      await bob.invoke(IPC.admin.uploadFile, { kind: 'pem', name: 'x', contentBase64: 'QQ==' })
    ).toMatchObject({ ok: false, error: { code: 'errors:auth.forbidden' } })
  })
})

/** Event channels received by a client since its frames were last cleared, deduplicated. */
function eventOrder(client: TestClient): string[] {
  const channels: string[] = []
  for (const frame of client.socket.frames) {
    if (frame.type === 'event' && channels.at(-1) !== frame.channel) channels.push(frame.channel)
  }
  return channels
}

const ERIN: CurrentUser = { sub: 'erin', name: 'Erin', isAdmin: false, groups: ['devs'] }
const DAVE: CurrentUser = { sub: 'dave', name: 'Dave', isAdmin: false }
const devs = { kind: 'group', id: 'devs' } as const

describe('groups', () => {
  let erin: TestClient
  let dave: TestClient

  beforeEach(async () => {
    erin = await signIn(test.app, ERIN)
    dave = await signIn(test.app, DAVE)
    await alice.call(IPC.admin.saveGroup, { id: 'devs', name: 'Developers' })
  })

  const listed = async (client: TestClient): Promise<string[]> =>
    (await client.call<SavedConnection[]>(IPC.connections.list)).map((c) => c.config.id)

  it('gives access through a group only, from the sign-in claim', async () => {
    expect(erin.user.groups).toEqual(['devs'])
    expect(await listed(erin)).toEqual([])
    erin.socket.frames.length = 0
    await alice.call(IPC.admin.setAssignment, {
      subject: devs,
      connectionId: 'c2',
      access: 'read'
    })
    expect(erin.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    expect(
      (erin.socket.events(IPC_EVENTS.connections.changed).at(-1) as SavedConnection[]).map((c) => [
        c.config.id,
        c.access
      ])
    ).toEqual([['c2', 'read']])
    await erin.call(IPC.connections.connect, { connectionId: 'c2' })
    const result = await erin.call<FindResponse>(IPC.query.find, findRequest('c2'))
    expect(result).toBeTruthy()
    // Read through the group: management stays refused.
    expect(await erin.invoke(IPC.admin.listUsers)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    expect(await alice.call<Assignment[]>(IPC.admin.listAssignments)).toContainEqual({
      subject: devs,
      connectionId: 'c2',
      access: 'read'
    })
  })

  it('applies local membership, assignment and group deletion live', async () => {
    await alice.call(IPC.admin.setAssignment, { subject: devs, connectionId: 'c2', access: 'read' })
    dave.socket.frames.length = 0
    // Local membership: Dave gains access at once.
    await alice.call(IPC.admin.setGroupMembers, { id: 'devs', members: ['dave'] })
    expect(dave.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    expect(dave.user.groups).toEqual(['devs'])
    expect(await listed(dave)).toEqual(['c2'])
    await dave.call(IPC.connections.connect, { connectionId: 'c2' })
    await erin.call(IPC.connections.connect, { connectionId: 'c2' })

    // Raising the group's level reaches both members.
    erin.socket.frames.length = 0
    await alice.call(IPC.admin.setAssignment, {
      subject: devs,
      connectionId: 'c2',
      access: 'readwrite'
    })
    expect(erin.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    expect(
      (erin.socket.events(IPC_EVENTS.connections.changed).at(-1) as SavedConnection[])[0]?.access
    ).toBe('readwrite')

    // Removing the local membership revokes Dave only.
    dave.socket.frames.length = 0
    erin.socket.frames.length = 0
    await alice.call(IPC.admin.setGroupMembers, { id: 'devs', members: [] })
    expect(dave.socket.events(IPC_EVENTS.connections.status)).toEqual([
      { connectionId: 'c2', state: 'disconnected', reason: 'accessRevoked' }
    ])
    // Erin is unaffected. Only access and status events are checked: a connect saves
    // lastConnectedAt asynchronously, so a late connections:changed frame may still arrive.
    expect(erin.socket.events(IPC_EVENTS.access.changed)).toEqual([])
    expect(erin.socket.events(IPC_EVENTS.connections.status)).toEqual([])
    expect(test.app.shared.usersOf('c2')).toEqual(['erin'])

    // Deleting the group revokes Erin, and drops its assignments.
    await alice.call(IPC.admin.deleteGroup, { id: 'devs' })
    expect(erin.socket.events(IPC_EVENTS.connections.status)).toEqual([
      { connectionId: 'c2', state: 'disconnected', reason: 'accessRevoked' }
    ])
    expect(eventOrder(erin)).toEqual([
      IPC_EVENTS.connections.changed,
      IPC_EVENTS.connections.status,
      IPC_EVENTS.access.changed
    ])
    expect(await erin.invoke(IPC.query.find, findRequest('c2'))).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    const groups = await alice.call<AdminGroup[]>(IPC.admin.listGroups)
    // Erin's claim still names devs: it is listed as seen at sign-in, not managed.
    expect(groups).toEqual([
      {
        id: 'devs',
        name: 'devs',
        managed: false,
        isAdminGroup: false,
        providerNames: [],
        members: [],
        signInMembers: ['erin'],
        smartShell: false
      }
    ])
    expect(
      (await alice.call<Assignment[]>(IPC.admin.listAssignments)).filter(
        (a) => a.subject.kind === 'group'
      )
    ).toEqual([])
  })

  it('removing a user revokes their access live', async () => {
    await alice.call(IPC.admin.setGroupMembers, { id: 'devs', members: ['dave'] })
    await alice.call(IPC.admin.setAssignment, { subject: devs, connectionId: 'c2', access: 'read' })
    await dave.call(IPC.connections.connect, { connectionId: 'c2' })
    dave.socket.frames.length = 0
    await alice.call(IPC.admin.removeUser, { sub: 'dave' })
    expect(dave.socket.events(IPC_EVENTS.connections.status)).toEqual([
      { connectionId: 'c2', state: 'disconnected', reason: 'accessRevoked' }
    ])
    expect(dave.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    // Their sessions end too (any sign-in mode).
    expect(await test.app.sessions.get(dave.sessionId)).toBeUndefined()
  })

  it('linking a sign-in value to a group gives its users access live', async () => {
    const dn = 'CN=Devs,OU=Groups,DC=example,DC=com'
    const gina = await signIn(test.app, { sub: 'gina', name: 'Gina', isAdmin: false, groups: [dn] })
    expect(gina.user.groups).toEqual([])
    await alice.call(IPC.admin.setAssignment, { subject: devs, connectionId: 'c2', access: 'read' })
    const before = await alice.call<AdminGroup[]>(IPC.admin.listGroups)
    expect(before.find((g) => g.id === dn)).toMatchObject({
      managed: false,
      signInMembers: ['gina']
    })
    expect(
      (await alice.call<KnownUser[]>(IPC.admin.listUsers)).find((u) => u.sub === 'gina')
    ).toMatchObject({ lastSignInGroups: [dn], groups: [] })

    gina.socket.frames.length = 0
    const linked = await alice.call<AdminGroup>(IPC.admin.linkProviderName, {
      value: dn,
      groupId: 'devs'
    })
    expect(linked).toMatchObject({ id: 'devs', providerNames: [dn] })
    expect(linked.signInMembers).toContain('gina')
    expect(gina.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    expect(gina.user.groups).toEqual(['devs'])
    expect(await listed(gina)).toEqual(['c2'])

    // A provider name belongs to one group only.
    await alice.call(IPC.admin.saveGroup, { id: 'ops', name: 'Ops' })
    expect(
      await alice.invoke(IPC.admin.linkProviderName, { value: dn, groupId: 'ops' })
    ).toMatchObject({ ok: false, error: { code: 'errors:admin.providerNameTaken' } })

    // Removing it through saveGroup takes the access away live.
    await alice.call(IPC.admin.saveGroup, { id: 'devs', name: 'Developers', providerNames: [] })
    expect(gina.user.groups).toEqual([])
    expect(await listed(gina)).toEqual([])
  })

  it('validates group requests', async () => {
    for (const [channel, request] of [
      [IPC.admin.saveGroup, { id: 'Not Valid', name: 'x' }],
      [IPC.admin.saveGroup, { id: 'a'.repeat(65), name: 'x' }],
      [IPC.admin.saveGroup, { id: 'ok', name: '' }],
      [IPC.admin.setGroupMembers, { id: 'devs', members: 'dave' }],
      [IPC.admin.setGroupMembers, { id: 'devs', members: ['nobody'] }],
      [IPC.admin.saveGroup, { id: 'ok', name: 'x', providerNames: 'CN=x' }],
      [IPC.admin.saveGroup, { id: 'ok', name: 'x', providerNames: ['  '] }],
      [IPC.admin.saveGroup, { id: 'ok', name: 'x', providerNames: ['x'.repeat(257)] }],
      [
        IPC.admin.saveGroup,
        { id: 'ok', name: 'x', providerNames: Array.from({ length: 51 }, (_, i) => `g${i}`) }
      ],
      [IPC.admin.linkProviderName, { value: '', groupId: 'devs' }],
      [IPC.admin.linkProviderName, { value: 'x', groupId: 'Not Valid' }],
      [IPC.admin.linkProviderName, { value: 'x', groupId: 'ghosts' }],
      [IPC.admin.setAssignment, { subject: { kind: 'team', id: 'x' }, connectionId: 'c1' }],
      [
        IPC.admin.setAssignment,
        { subject: { kind: 'group', id: 'ghosts' }, connectionId: 'c1', access: 'read' }
      ]
    ] as const) {
      expect(await alice.invoke(channel, request), channel).toMatchObject({
        ok: false,
        error: { code: 'errors:ipc.invalidRequest' }
      })
    }
    // The request shape from before groups still works for users.
    await alice.call(IPC.admin.setAssignment, { sub: 'dave', connectionId: 'c1', access: 'read' })
    expect(await listed(dave)).toEqual(['c1'])
  })
})

describe('admin groups (MONGROVE_ADMIN_GROUPS)', () => {
  let ops: TestApp

  beforeEach(async () => {
    ops = await createTestApp({ adminGroups: new Set(['ops']) })
  })

  afterEach(async () => {
    await ops.cleanup()
  })

  it('makes members admins, from a claim at sign-in or a local membership live', async () => {
    const root = await signIn(ops.app, ALICE)
    const frank = await signIn(ops.app, {
      sub: 'frank',
      name: 'Frank',
      isAdmin: false,
      groups: ['ops']
    })
    expect(frank.user.isAdmin).toBe(true)
    expect(await frank.invoke(IPC.admin.listUsers)).toMatchObject({ ok: true })

    const dave = await signIn(ops.app, DAVE)
    expect(await dave.invoke(IPC.admin.listUsers)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    await root.call(IPC.admin.saveGroup, { id: 'ops', name: 'Operations' })
    dave.socket.frames.length = 0
    await root.call(IPC.admin.setGroupMembers, { id: 'ops', members: ['dave'] })
    expect(dave.socket.events(IPC_EVENTS.access.changed)).toEqual([null])
    expect(await dave.call(IPC.app.getInfo)).toMatchObject({
      user: { sub: 'dave', isAdmin: true, groups: ['ops'] }
    })
    expect(await dave.invoke(IPC.admin.listUsers)).toMatchObject({ ok: true })

    await root.call(IPC.admin.setGroupMembers, { id: 'ops', members: [] })
    expect(dave.user.isAdmin).toBe(false)
    expect(await dave.invoke(IPC.admin.listUsers)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
  })
})

describe('per-user data and events', () => {
  it('keeps settings per user and sends changes only to that user', async () => {
    const bobOther = await signIn(test.app, BOB)
    const updated = await bob.call<Settings>(IPC.settings.set, { theme: 'dark' })
    expect(updated.theme).toBe('dark')
    expect((await carol.call<Settings>(IPC.settings.get)).theme).toBe('system')
    expect(bob.socket.events(IPC_EVENTS.settings.changed)).toHaveLength(1)
    expect(bobOther.socket.events(IPC_EVENTS.settings.changed)).toHaveLength(1)
    expect(carol.socket.events(IPC_EVENTS.settings.changed)).toEqual([])
    expect(alice.socket.events(IPC_EVENTS.settings.changed)).toEqual([])
  })

  it('sends each socket the connection list filtered for its user', async () => {
    for (const client of [alice, bob, carol]) client.socket.frames.length = 0
    await alice.call(IPC.connections.save, {
      config: connectionConfig('c1', port, { name: 'Renamed' }),
      secrets: {}
    })
    const lastFor = (client: TestClient): SavedConnection[] =>
      client.socket.events(IPC_EVENTS.connections.changed).at(-1) as SavedConnection[]
    expect(lastFor(alice).map((c) => c.config.id)).toEqual(['c1', 'c2'])
    expect(lastFor(bob).map((c) => [c.config.name, c.access])).toEqual([['Renamed', 'read']])
    expect(lastFor(bob)[0]?.config.auth.username).toBeUndefined()
  })

  it('keeps window sessions per browser tab and recent tabs per user', async () => {
    const session = {
      tabs: [{ tab: { id: 't1' }, state: {} }],
      activeTabId: 't1',
      connectionIds: []
    }
    const other = await signIn(test.app, BOB)
    await bob.call(IPC.session.save, session)
    expect(await bob.call(IPC.session.load)).toEqual(session)
    expect(await other.call(IPC.session.load)).toBeNull()
    expect(await carol.call(IPC.session.load)).toBeNull()
    const { windowId } = await bob.call<{ windowId: number }>(IPC.windows.current)
    expect(windowId).toBe(bob.socket.windowId)

    await bob.call(IPC.session.addRecentTabs, {
      connectionId: 'c1',
      tabs: session.tabs,
      activeTabId: 't1'
    })
    expect(await bob.call(IPC.session.recentTabs, { connectionId: 'c1' })).toMatchObject({
      activeTabId: 't1'
    })
    expect(await carol.call(IPC.session.recentTabs, { connectionId: 'c1' })).toBeNull()
  })

  it('reports the server mode and the user in AppInfo', async () => {
    expect(await bob.call(IPC.app.getInfo)).toMatchObject({
      mode: 'server',
      user: { sub: 'bob', name: 'Bob', isAdmin: false }
    })
    expect(await test.app.registrar.invoke(IPC.app.getInfo, undefined, null)).toMatchObject({
      ok: true,
      value: { mode: 'server', user: null }
    })
  })

  it('lists known users with admins from configuration', async () => {
    await alice.call(IPC.admin.addUser, { sub: 'erin', name: 'Erin' })
    const users = await alice.call<KnownUser[]>(IPC.admin.listUsers)
    expect(users.map((u) => [u.sub, u.isAdmin, u.lastSignInAt === null])).toEqual([
      ['alice', true, false],
      ['bob', false, false],
      ['carol', false, false],
      ['erin', false, true]
    ])
    expect(await alice.invoke(IPC.admin.removeUser, { sub: 'alice' })).toMatchObject({
      ok: false,
      error: { code: 'errors:ipc.invalidRequest' }
    })
  })

  it('closes the sockets of a session that ends', async () => {
    await test.app.sessions.destroy(bob.sessionId, 'signedOut')
    expect(bob.socket.frames.at(-1)).toEqual({ type: 'sessionEnded', reason: 'signedOut' })
    expect(bob.socket.closed?.code).toBe(4401)
    expect(carol.socket.closed).toBeUndefined()
  })
})
