/**
 * The cross-replica confirmation relay over the state database, with change streams (a
 * one-member replica set) and with polling (a standalone server).
 */
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { McpConfirmRequest } from '@shared/types/mcp'
import type { MongoState } from '../state/mongo-state'
import { connectState, freshDatabase } from '../state/state-test-support'
import { BOB, FakeSocket, eventually } from '../test-support'
import { SocketHub } from '../ws/socket-hub'
import { McpConfirmRelay, type RelayAnswer, type RelayHandlers } from './confirm-relay'

const request: McpConfirmRequest = {
  id: 'r1',
  expiresAt: new Date(60_000).toISOString(),
  client: 'Claude Code',
  tool: 'update_documents',
  connectionId: 'c1',
  connectionName: 'Orders',
  environment: 'test',
  color: null,
  database: 'shop',
  collection: 'orders',
  // Strings starting with "$" must stay text (pipeline updates).
  operation: '$set',
  affected: 1,
  warning: null,
  samples: ['{ "$where": "$x" }'],
  reason: null,
  canTrust: true
}

interface Recorder extends RelayHandlers {
  events: string[]
  answers: RelayAnswer[]
}

function recorder(): Recorder {
  const events: string[] = []
  const answers: RelayAnswer[] = []
  return {
    events,
    answers,
    show: (id, sub, shown) => events.push(`show ${id} ${sub} ${shown.operation}`),
    closed: (id, sub) => events.push(`closed ${id} ${sub}`),
    answered: (id, sub, _target, answer) => {
      answers.push(answer)
      events.push(`answered ${id} ${sub}`)
    },
    returned: (id, sub) => events.push(`returned ${id} ${sub}`)
  }
}

const servers: { name: string; uri: () => string }[] = []
let replSet: MongoMemoryReplSet
let standalone: MongoMemoryServer

beforeAll(async () => {
  ;[replSet, standalone] = await Promise.all([
    MongoMemoryReplSet.create({ replSet: { count: 1, name: 'rs-relay' } }),
    MongoMemoryServer.create()
  ])
})

afterAll(async () => {
  await Promise.all([replSet.stop(), standalone.stop()])
})

servers.push(
  { name: 'change stream', uri: () => replSet.getUri() },
  { name: 'polling', uri: () => standalone.getUri() }
)

describe.each(servers)('McpConfirmRelay ($name)', ({ name, uri }) => {
  const opened: { state: MongoState; relay: McpConfirmRelay }[] = []

  afterEach(async () => {
    for (const { state, relay } of opened.splice(0)) {
      await relay.stop()
      await state.close()
    }
  })

  async function open(database: string, hub = new SocketHub()) {
    const state = await connectState(uri(), database)
    expect(state.feedMode).toBe(name === 'change stream' ? 'changeStream' : 'polling')
    const relay = new McpConfirmRelay(state, hub, { presenceCheckMs: 20, log: () => undefined })
    const handlers = recorder()
    relay.start(handlers)
    opened.push({ state, relay })
    return { state, relay, handlers, hub }
  }

  it('carries a request to its target, the answer back, then closes it', async () => {
    const database = freshDatabase()
    const origin = await open(database)
    const target = await open(database)

    await origin.relay.post('r1', 'bob', target.relay.replicaId, request)
    await eventually(() => expect(target.handlers.events).toEqual(['show r1 bob $set']))
    expect(origin.handlers.events).toEqual([])

    // Only the user it was sent to, on the target, can answer.
    await expect(
      origin.relay.answer('r1', 'bob', { decision: 'allow', trust: true })
    ).resolves.toBe(false)
    await expect(
      target.relay.answer('r1', 'carol', { decision: 'allow', trust: true })
    ).resolves.toBe(false)
    await expect(
      target.relay.answer('r1', 'bob', { decision: 'allow', trust: true })
    ).resolves.toBe(true)
    await eventually(() => expect(origin.handlers.events).toEqual(['answered r1 bob']))
    expect(origin.handlers.answers).toEqual([{ decision: 'allow', trust: true }])
    // Answered once only.
    await expect(
      target.relay.answer('r1', 'bob', { decision: 'deny', trust: false })
    ).resolves.toBe(false)

    await origin.relay.close('r1')
    await eventually(() => expect(target.handlers.events).toContain('closed r1 bob'))
    const record = await origin.state.collection('mcp_confirmations').findOne({})
    expect(record).toMatchObject({ _id: 'r1', state: 'closed' })
    expect(record).not.toHaveProperty('request')
    expect(record).not.toHaveProperty('answer')
  })

  it('hands a request back, and can post it to the same target again', async () => {
    const database = freshDatabase()
    const origin = await open(database)
    const target = await open(database)
    await origin.relay.post('r1', 'bob', target.relay.replicaId, request)
    await eventually(() => expect(target.handlers.events).toHaveLength(1))
    await target.relay.giveBack('r1')
    await eventually(() => expect(origin.handlers.events).toEqual(['returned r1 bob']))
    await origin.relay.post('r1', 'bob', target.relay.replicaId, request)
    await eventually(() => expect(target.handlers.events).toHaveLength(2))
  })

  it('publishes presence and finds the most recent other replica', async () => {
    const database = freshDatabase()
    const origin = await open(database)
    const hubB = new SocketHub()
    const hubC = new SocketHub()
    const b = await open(database, hubB)
    const c = await open(database, hubC)
    const onB = new FakeSocket(1, 's1', BOB)
    const onC = new FakeSocket(1, 's2', BOB)
    onB.lastActiveAt = 1000
    onC.lastActiveAt = 2000
    hubB.add(onB)
    hubC.add(onC)
    await b.relay.syncPresence()
    await c.relay.syncPresence()

    expect(await origin.relay.mostRecentRemote('bob')).toEqual({
      replica: c.relay.replicaId,
      lastActiveAt: 2000
    })
    expect(await origin.relay.mostRecentRemote('carol')).toBeUndefined()
    // C gave a request back: skipped while nothing new happened there…
    const exclude = new Map([[c.relay.replicaId, 2000]])
    expect((await origin.relay.mostRecentRemote('bob', exclude))?.replica).toBe(b.relay.replicaId)
    // …and chosen again after new activity on C.
    onC.lastActiveAt = 3000
    await c.relay.syncPresence()
    expect((await origin.relay.mostRecentRemote('bob', exclude))?.replica).toBe(c.relay.replicaId)
    // A replica never finds itself.
    expect((await c.relay.mostRecentRemote('bob'))?.replica).toBe(b.relay.replicaId)

    hubB.remove(1)
    await b.relay.syncPresence()
    expect((await c.relay.mostRecentRemote('bob'))?.replica).toBeUndefined()
    await c.relay.stop()
    expect(await origin.relay.mostRecentRemote('bob')).toBeUndefined()
  })
})
