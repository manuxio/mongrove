/**
 * Two server instances ("replicas") sharing one state database (features/server-replicas.md):
 * a sign-in on A is valid on B, admin changes on A reach B's browser tabs, a tab that
 * reconnects to B finds its connections open again, and a sign-out on A closes B's sockets.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MongoClient } from 'mongodb'
import type { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { IPC, IPC_EVENTS } from '@shared/ipc-contract'
import { SERVER_WS_PATH } from '@shared/server-protocol'
import type { ConnectionStatus, SavedConnection } from '@shared/types/connection'
import type { Settings } from '@shared/types/settings'
import type { IpcResult } from '@shared/types/ipc'
import { createServerApp, type ServerApp } from '../app'
import { isReady } from '../http/server'
import {
  ALICE,
  BOB,
  FakeSocket,
  connectionConfig,
  eventually,
  signIn,
  testConfig,
  type TestClient
} from '../test-support'
import { checkUpgrade } from '../ws/ws-server'
import { freshDatabase, openSharedState, startMongo } from './state-test-support'

let mongo: MongoMemoryServer
let port: number

beforeAll(async () => {
  mongo = await startMongo()
  port = Number(new URL(mongo.getUri()).port)
  const client = await MongoClient.connect(mongo.getUri())
  await client.db('shop').collection('orders').insertOne({ n: 1 })
  await client.close()
})

afterAll(async () => {
  await mongo.stop()
})

interface Replica {
  app: ServerApp
  dir: string
}

let a: Replica
let b: Replica
const secretKey = randomBytes(32)

async function replica(database: string): Promise<Replica> {
  const dir = await mkdtemp(join(tmpdir(), 'mongrove-replica-'))
  const config = testConfig(dir, { secretKey })
  const state = await openSharedState(mongo.getUri(), database, { dataDir: dir })
  const app = await createServerApp(config, { sessionWriteDelayMs: 5, idleCloseMs: 100, state })
  return { app, dir }
}

beforeEach(async () => {
  const database = freshDatabase()
  a = await replica(database)
  b = await replica(database)
})

afterEach(async () => {
  for (const { app, dir } of [a, b]) {
    await app.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  }
})

/** A browser tab of an existing session, connected to `app` (as after a reconnect). */
async function attach(app: ServerApp, sessionId: string): Promise<TestClient> {
  const session = await app.sessions.touch(sessionId)
  if (!session) throw new Error('no session on this replica')
  const socket = new FakeSocket(app.hub.nextId(), session.id, session.user)
  app.hub.add(socket)
  socket.windowId = (await app.users.get(session.user.sub)).attach(null)
  const invoke = (channel: string, request?: unknown): Promise<IpcResult<unknown>> =>
    app.registrar.invoke(channel, request, {
      user: session.user,
      sessionId: session.id,
      socketId: socket.id
    })
  return {
    user: session.user,
    sessionId: session.id,
    socket,
    invoke,
    async call<T>(channel: string, request?: unknown): Promise<T> {
      const result = await invoke(channel, request)
      if (!result.ok) throw new Error(result.error.code)
      return result.value as T
    }
  }
}

function upgradeRequest(sessionId: string): IncomingMessage {
  return {
    url: SERVER_WS_PATH,
    headers: { origin: 'http://localhost:8080', cookie: `mongrove_sid=${sessionId}` }
  } as unknown as IncomingMessage
}

describe('two replicas sharing a state database', () => {
  it('accepts on B a session signed in on A (HTTP and WebSocket)', async () => {
    const alice = await signIn(a.app, ALICE)
    const session = await b.app.sessions.get(alice.sessionId)
    expect(session?.user).toMatchObject({ sub: 'alice', isAdmin: true })
    const check = await checkUpgrade(b.app, upgradeRequest(alice.sessionId))
    expect('session' in check && check.session.user.sub).toBe('alice')
    expect(await isReady(b.app)).toBe(true)
  })

  it('shows on B the admin changes made on A, live', async () => {
    const alice = await signIn(a.app, ALICE)
    const bob = await signIn(b.app, BOB)
    await alice.call(IPC.connections.save, {
      config: connectionConfig('c1', port, { name: 'Orders' }),
      secrets: { password: 'Sup3r-Secret' }
    })
    await alice.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'c1', access: 'read' })

    await eventually(() => expect(b.app.access.accessFor('bob', 'c1')).toBe('read'))
    await eventually(() =>
      expect(bob.socket.events(IPC_EVENTS.connections.changed).at(-1)).toMatchObject([
        { config: { id: 'c1' }, access: 'read' }
      ])
    )
    const list = await bob.call<SavedConnection[]>(IPC.connections.list)
    expect(list.map((c) => c.config.id)).toEqual(['c1'])
    // Connection and secrets saved on A are usable on B.
    const status = await bob.call<ConnectionStatus>(IPC.connections.connect, { connectionId: 'c1' })
    expect(status.state).toBe('connected')

    // Revoked on A: B disconnects bob and tells his tab.
    const before = bob.socket.events(IPC_EVENTS.access.changed).length
    await alice.call(IPC.admin.setAssignment, { sub: 'bob', connectionId: 'c1', access: null })
    await eventually(() =>
      expect(bob.socket.events(IPC_EVENTS.access.changed).length).toBeGreaterThan(before)
    )
    expect(b.app.shared.isConnected('bob', 'c1')).toBe(false)
    expect(bob.socket.events(IPC_EVENTS.connections.status).at(-1)).toMatchObject({
      connectionId: 'c1',
      state: 'disconnected',
      reason: 'accessRevoked'
    })
  })

  it('keeps the changes of both replicas (no lost update)', async () => {
    const alice = await signIn(a.app, ALICE)
    const aliceOnB = await attach(b.app, alice.sessionId)
    await Promise.all([
      alice.call(IPC.admin.addUser, { sub: 'dave', name: 'Dave' }),
      aliceOnB.call(IPC.admin.addUser, { sub: 'erin', name: 'Erin' }),
      signIn(a.app, { sub: 'frank', name: 'Frank', isAdmin: false }),
      signIn(b.app, { sub: 'grace', name: 'Grace', isAdmin: false })
    ])
    await eventually(() => {
      for (const app of [a.app, b.app]) {
        const subs = app.access.listUsers().map((u) => u.sub)
        expect(subs).toEqual(expect.arrayContaining(['dave', 'erin', 'frank', 'grace']))
      }
    })
  })

  it('reopens on B the connections a tab had open on A', async () => {
    const alice = await signIn(a.app, ALICE)
    await alice.call(IPC.connections.save, {
      config: connectionConfig('c1', port, { name: 'Orders' }),
      secrets: {}
    })
    await alice.call(IPC.connections.connect, { connectionId: 'c1' })
    await eventually(() => expect(b.app.connections.store.get('c1')).toBeDefined())

    // A goes away; the tab reconnects to B with the same session.
    const tab = await attach(b.app, alice.sessionId)
    await tab.call(IPC.connections.statuses)
    await eventually(() => expect(b.app.shared.isConnected('alice', 'c1')).toBe(true))
    await expect
      .poll(async () => (await tab.call<ConnectionStatus[]>(IPC.connections.statuses))[0]?.state)
      .toBe('connected')
  })

  it('closes on B the sockets of a session signed out on A', async () => {
    const bob = await signIn(a.app, BOB)
    const tab = await attach(b.app, bob.sessionId)
    await a.app.sessions.destroy(bob.sessionId, 'signedOut')
    await eventually(() => expect(tab.socket.closed?.code).toBe(4401))
  })

  it('sends a user’s settings changed on A to their tab on B', async () => {
    const bob = await signIn(a.app, BOB)
    const tab = await attach(b.app, bob.sessionId)
    await bob.call(IPC.settings.set, { query: { pageSize: 20 } })
    await eventually(() =>
      expect(
        (tab.socket.events(IPC_EVENTS.settings.changed).at(-1) as Settings | undefined)?.query
          .pageSize
      ).toBe(20)
    )
  })

  it('reports not ready when the state database is gone', async () => {
    await b.app.state.close()
    expect(await isReady(b.app)).toBe(false)
  })
})
