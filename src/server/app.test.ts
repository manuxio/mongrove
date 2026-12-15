import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { IPC, IPC_EVENTS } from '@shared/ipc-contract'
import type { Assignment, KnownUser } from '@shared/types/auth'
import type { ConnectionStatus, SavedConnection } from '@shared/types/connection'
import type { FindResponse } from '@shared/types/query'
import type { Settings } from '@shared/types/settings'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  ALICE,
  BOB,
  CAROL,
  connectionConfig,
  createTestApp,
  eventually,
  signIn,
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
    expect(Object.values(view?.secrets ?? {})).toEqual([false, false, false, false])

    const forAlice = await alice.call<SavedConnection[]>(IPC.connections.list)
    expect(forAlice.map((c) => [c.config.id, c.access])).toEqual([
      ['c1', 'readwrite'],
      ['c2', 'readwrite']
    ])
    expect(forAlice[0]?.secrets.password).toBe(true)

    const dave = await signIn(test.app, { sub: 'dave', name: 'Dave', isAdmin: false })
    expect(await dave.call(IPC.connections.list)).toEqual([])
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

  it('closes the sockets of a session that ends', () => {
    test.app.sessions.destroy(bob.sessionId, 'signedOut')
    expect(bob.socket.frames.at(-1)).toEqual({ type: 'sessionEnded', reason: 'signedOut' })
    expect(bob.socket.closed?.code).toBe(4401)
    expect(carol.socket.closed).toBeUndefined()
  })
})
