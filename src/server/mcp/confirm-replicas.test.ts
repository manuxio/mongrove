/**
 * MCP write confirmations with two replicas sharing a state database
 * (features/server-replicas.md, "MCP write confirmations"): the request reaches the user's
 * most recent tab on whichever replica holds it, the answer comes back to the replica that
 * serves the tool call, and a closed tab moves the request to the user's other tab.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { IPC, IPC_EVENTS } from '@shared/ipc-contract'
import type { McpConfirmRequest } from '@shared/types/mcp'
import type { McpCaller, McpConfirmQuestion } from '../../main/services/mcp/types'
import { createServerApp, type ServerApp } from '../app'
import { STATE_COLLECTIONS } from '../state/mongo-state'
import { freshDatabase, openSharedState, startMongo } from '../state/state-test-support'
import { BOB, FakeSocket, eventually, signIn, testConfig, type TestClient } from '../test-support'

let mongo: MongoMemoryServer

beforeAll(async () => {
  mongo = await startMongo()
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

async function replica(database: string, timeoutMs?: number): Promise<Replica> {
  const dir = await mkdtemp(join(tmpdir(), 'mongrove-confirm-'))
  const config = testConfig(dir, { secretKey })
  const state = await openSharedState(mongo.getUri(), database, { dataDir: dir })
  const app = await createServerApp(config, {
    sessionWriteDelayMs: 5,
    idleCloseMs: 100,
    state,
    mcpRelay: { presenceCheckMs: 20, log: () => undefined },
    ...(timeoutMs === undefined ? {} : { mcpConfirmTimeoutMs: timeoutMs })
  })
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

const caller: McpCaller = { sub: 'bob', client: 'Claude Code', tokenKind: 'pat', trustKey: 'k' }
const question: McpConfirmQuestion = {
  client: 'Claude Code',
  tool: 'insert_documents',
  connectionId: 'c1',
  connectionName: 'Orders',
  environment: 'test',
  color: null,
  database: 'shop',
  collection: 'orders',
  operation: 'db.orders.insertMany([{ "$set": 1 }])',
  affected: 1,
  warning: null,
  samples: [],
  reason: null,
  canTrust: true
}

function requests(socket: FakeSocket): McpConfirmRequest[] {
  return socket.events(IPC_EVENTS.mcp.confirmRequest) as McpConfirmRequest[]
}

/** A second tab of `client`'s session on `app`. */
async function secondTab(app: ServerApp, client: TestClient): Promise<TestClient> {
  const socket = new FakeSocket(app.hub.nextId(), client.sessionId, client.user)
  app.hub.add(socket)
  socket.windowId = (await app.users.get(client.user.sub)).attach(null)
  const invoke: TestClient['invoke'] = (channel, request) =>
    app.registrar.invoke(channel, request, {
      user: client.user,
      sessionId: client.sessionId,
      socketId: socket.id
    })
  return {
    user: client.user,
    sessionId: client.sessionId,
    socket,
    invoke,
    async call<T>(channel: string, request?: unknown): Promise<T> {
      const result = await invoke(channel, request)
      if (!result.ok) throw new Error(result.error.code)
      return result.value as T
    }
  }
}

/** Waits until `app` has published that `sub`'s tabs there were last active at `at`. */
async function presenceIs(app: ServerApp, sub: string, at: number | null): Promise<void> {
  const mongoState = app.state.mongo
  if (!mongoState) throw new Error('no shared state')
  const replicaId = mongoState.replicaId
  const presence = mongoState.collection<{ _id: string; lastActiveAt: number }>(
    STATE_COLLECTIONS.tabPresence
  )
  for (let i = 0; i < 500; i++) {
    const record = await presence.findOne({ _id: `${replicaId}:${sub}` })
    if ((record?.lastActiveAt ?? null) === at) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`presence of ${sub} never became ${at}`)
}

/** Simulates a browser tab closing on `app`. */
function closeTab(app: ServerApp, tab: TestClient): void {
  app.hub.remove(tab.socket.id)
  app.onSocketClosed(tab.socket.id)
}

async function answer(
  tab: TestClient,
  id: string,
  decision: 'allow' | 'deny',
  trust = false
): Promise<void> {
  await tab.call(IPC.mcp.answerConfirmation, { id, decision, trust })
}

describe('MCP write confirmations across replicas', () => {
  it('shows on B a write served by A, and returns the answer to A', async () => {
    const bob = await signIn(b.app, BOB)
    bob.socket.lastActiveAt = 1000
    await presenceIs(b.app, 'bob', 1000)

    const pending = a.app.mcpConfirmations.confirm(question, caller)
    await eventually(() => expect(requests(bob.socket)).toHaveLength(1))
    const request = requests(bob.socket)[0]
    expect(request).toMatchObject({ tool: 'insert_documents', operation: question.operation })

    await answer(bob, request?.id ?? '', 'allow', true)
    await expect(pending).resolves.toEqual({ outcome: 'allowed', trust: true })
    await eventually(() =>
      expect(bob.socket.events(IPC_EVENTS.mcp.confirmClosed)).toEqual([{ id: request?.id }])
    )
    // A second answer is refused: the request is closed.
    const again = await bob.invoke(IPC.mcp.answerConfirmation, {
      id: request?.id,
      decision: 'deny'
    })
    expect(again.ok).toBe(false)
    // The request text does not stay in the state database.
    const record = await a.app.state.mongo
      ?.collection(STATE_COLLECTIONS.mcpConfirmations)
      .findOne({ _id: request?.id as unknown as never })
    expect(record).toMatchObject({ state: 'closed' })
    expect(record).not.toHaveProperty('request')
    expect(b.app.mcpConfirmations.hostedCount()).toBe(0)
  })

  it('passes a denial back', async () => {
    const bob = await signIn(b.app, BOB)
    bob.socket.lastActiveAt = 1000
    await presenceIs(b.app, 'bob', 1000)
    const pending = a.app.mcpConfirmations.confirm(question, caller)
    await eventually(() => expect(requests(bob.socket)).toHaveLength(1))
    await answer(bob, requests(bob.socket)[0]?.id ?? '', 'deny')
    await expect(pending).resolves.toEqual({ outcome: 'denied' })
  })

  it('denies at once when the user has no tab on any replica', async () => {
    await expect(a.app.mcpConfirmations.confirm(question, caller)).resolves.toEqual({
      outcome: 'noSession'
    })
  })

  it('refuses an answer from another user', async () => {
    const bob = await signIn(b.app, BOB)
    bob.socket.lastActiveAt = 1000
    await presenceIs(b.app, 'bob', 1000)
    const pending = a.app.mcpConfirmations.confirm(question, caller)
    await eventually(() => expect(requests(bob.socket)).toHaveLength(1))
    const id = requests(bob.socket)[0]?.id ?? ''
    await expect(
      b.app.mcpConfirmations.answer('carol', { id, decision: 'allow', trust: false })
    ).rejects.toThrow()
    await answer(bob, id, 'deny')
    await expect(pending).resolves.toEqual({ outcome: 'denied' })
  })

  describe('a user with two tabs', () => {
    it('on two replicas: asks the most recent one, here or there', async () => {
      const onA = await signIn(a.app, BOB)
      const onB = await secondTab(b.app, onA)
      onA.socket.lastActiveAt = 1000
      onB.socket.lastActiveAt = 2000
      await presenceIs(b.app, 'bob', 2000)
      await presenceIs(a.app, 'bob', 1000)

      // B's tab is the most recent: the request crosses over.
      const first = a.app.mcpConfirmations.confirm(question, caller)
      await eventually(() => expect(requests(onB.socket)).toHaveLength(1))
      expect(requests(onA.socket)).toEqual([])
      await answer(onB, requests(onB.socket)[0]?.id ?? '', 'allow')
      await expect(first).resolves.toEqual({ outcome: 'allowed', trust: false })

      // Now A's tab is the most recent: shown there, nothing sent to B.
      onA.socket.lastActiveAt = 3000
      const second = a.app.mcpConfirmations.confirm(question, caller)
      await eventually(() => expect(requests(onA.socket)).toHaveLength(1))
      expect(requests(onB.socket)).toHaveLength(1)
      await answer(onA, requests(onA.socket)[0]?.id ?? '', 'deny')
      await expect(second).resolves.toEqual({ outcome: 'denied' })
    })

    it('on two replicas: moves the request to the other tab when the shown one closes', async () => {
      const onA = await signIn(a.app, BOB)
      const onB = await secondTab(b.app, onA)
      onA.socket.lastActiveAt = 1000
      onB.socket.lastActiveAt = 2000
      await presenceIs(b.app, 'bob', 2000)

      const pending = a.app.mcpConfirmations.confirm(question, caller)
      await eventually(() => expect(requests(onB.socket)).toHaveLength(1))
      closeTab(b.app, onB)
      // Given back by B, shown on the tab left on A.
      await eventually(() => expect(requests(onA.socket)).toHaveLength(1))
      const id = requests(onA.socket)[0]?.id
      expect(id).toBe(requests(onB.socket)[0]?.id)
      await answer(onA, id ?? '', 'allow')
      await expect(pending).resolves.toEqual({ outcome: 'allowed', trust: false })
    })

    it('on two replicas: moves a request shown on the origin to the tab on the other', async () => {
      const onA = await signIn(a.app, BOB)
      const onB = await secondTab(b.app, onA)
      onA.socket.lastActiveAt = 2000
      onB.socket.lastActiveAt = 1000
      await presenceIs(b.app, 'bob', 1000)

      const pending = a.app.mcpConfirmations.confirm(question, caller)
      await eventually(() => expect(requests(onA.socket)).toHaveLength(1))
      closeTab(a.app, onA)
      await eventually(() => expect(requests(onB.socket)).toHaveLength(1))
      await answer(onB, requests(onB.socket)[0]?.id ?? '', 'deny')
      await expect(pending).resolves.toEqual({ outcome: 'denied' })
    })

    it('on the other replica: moves the request between its two tabs', async () => {
      const first = await signIn(b.app, BOB)
      const second = await secondTab(b.app, first)
      first.socket.lastActiveAt = 2000
      second.socket.lastActiveAt = 1000
      await presenceIs(b.app, 'bob', 2000)

      const pending = a.app.mcpConfirmations.confirm(question, caller)
      await eventually(() => expect(requests(first.socket)).toHaveLength(1))
      expect(requests(second.socket)).toEqual([])
      closeTab(b.app, first)
      expect(requests(second.socket)).toHaveLength(1)
      await answer(second, requests(second.socket)[0]?.id ?? '', 'allow', true)
      await expect(pending).resolves.toEqual({ outcome: 'allowed', trust: true })
      // Both tabs of the user on B are told the dialog is closed.
      await eventually(() =>
        expect(second.socket.events(IPC_EVENTS.mcp.confirmClosed)).toHaveLength(1)
      )
    })

    it('denies when the last tab closes everywhere', async () => {
      const bob = await signIn(b.app, BOB)
      bob.socket.lastActiveAt = 1000
      await presenceIs(b.app, 'bob', 1000)
      const pending = a.app.mcpConfirmations.confirm(question, caller)
      await eventually(() => expect(requests(bob.socket)).toHaveLength(1))
      closeTab(b.app, bob)
      await expect(pending).resolves.toEqual({ outcome: 'noSession' })
    })
  })

  it('times out on the origin when the other replica never answers', async () => {
    await a.app.close()
    await rm(a.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    a = await replica(freshDatabaseOf(b), 200)
    const bob = await signIn(b.app, BOB)
    bob.socket.lastActiveAt = 1000
    await presenceIs(b.app, 'bob', 1000)
    const pending = a.app.mcpConfirmations.confirm(question, caller)
    await eventually(() => expect(requests(bob.socket)).toHaveLength(1))
    await expect(pending).resolves.toEqual({ outcome: 'timeout' })
    await eventually(() => expect(bob.socket.events(IPC_EVENTS.mcp.confirmClosed)).toHaveLength(1))
  })

  it('removes the presence when the last tab of the user closes', async () => {
    const bob = await signIn(b.app, BOB)
    bob.socket.lastActiveAt = 1000
    await presenceIs(b.app, 'bob', 1000)
    closeTab(b.app, bob)
    await presenceIs(b.app, 'bob', null)
  })
})

/** The state database name `replica` uses. */
function freshDatabaseOf(replica: Replica): string {
  const name = replica.app.state.mongo?.db.databaseName
  if (!name) throw new Error('no shared state')
  return name
}
