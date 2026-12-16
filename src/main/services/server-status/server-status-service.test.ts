import { MongoClient, type Document } from 'mongodb'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { SERVER_STATUS_ERROR_CODES } from '@shared/types/server-status'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import {
  escapeTypeKeys,
  parseServerStatus,
  processName,
  replicaMembers,
  ServerStatusService,
  toCurrentOpEntry
} from './server-status-service'

const DB = 'ssdb'

let env: TestServer
let service: ServerStatusService

function setTypedConfirmation(on: boolean): void {
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: on }
  }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new ServerStatusService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

async function waitFor<T>(probe: () => Promise<T | undefined>, timeoutMs = 10_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await probe()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe('overview', () => {
  it('parses a standalone server and counts operations', async () => {
    const first = await service.overview(TEST_CONNECTION_ID)
    expect(first.topology).toBe('standalone')
    expect(first.process).toBe('mongod')
    expect(first.version).toMatch(/^\d+\.\d+/)
    expect(first.host).not.toBe('')
    expect(first.storageEngine).toBeTypeOf('string')
    expect(first.uptimeSeconds).toBeGreaterThanOrEqual(0)
    expect(first.connections.current).toBeGreaterThan(0)
    expect(first.connections.available).toBeGreaterThan(0)
    expect(first.network.bytesIn).toBeGreaterThan(0)
    expect(first.opcounters.insert).toBeTypeOf('number')
    expect(first.replication).toBeUndefined()
    expect(Number.isNaN(Date.parse(first.sampledAt))).toBe(false)

    await env.client
      .db(DB)
      .collection('counted')
      .insertMany([{ a: 1 }, { a: 2 }, { a: 3 }])
    const second = await service.overview(TEST_CONNECTION_ID)
    expect(second.opcounters.insert).toBeGreaterThanOrEqual(first.opcounters.insert + 3)
    expect(second.opcounters.command).toBeGreaterThan(first.opcounters.command)
  })

  it('returns the raw serverStatus as canonical EJSON', async () => {
    const raw = fromIpc<Document>(await service.raw(TEST_CONNECTION_ID))
    expect(raw).toHaveProperty('uptime')
    expect(raw).toHaveProperty('opcounters')
  })
})

describe('parsing', () => {
  it('reads topology, cache, memory and replica set members', () => {
    const primaryTime = new Date('2026-01-01T00:00:10Z')
    const snapshot = parseServerStatus(
      {
        host: 'h:27017',
        version: '7.0.14',
        process: 'mongod',
        uptime: 3600,
        localTime: new Date('2026-01-01T00:00:00Z'),
        connections: { current: 5, available: 95, active: 2 },
        mem: { resident: 512, virtual: 1024 },
        network: { bytesIn: 10, bytesOut: 20, numRequests: 3 },
        opcounters: { insert: 1, query: 2, update: 3, delete: 4, getmore: 5, command: 6 },
        storageEngine: { name: 'wiredTiger' },
        wiredTiger: {
          cache: {
            'bytes currently in the cache': 100,
            'maximum bytes configured': 1000,
            'tracked dirty bytes in the cache': 7
          }
        }
      },
      { setName: 'rs0' },
      {
        available: true,
        setName: 'rs0',
        members: replicaMembers({
          members: [
            { name: 'a:1', stateStr: 'PRIMARY', health: 1, self: true, optimeDate: primaryTime },
            {
              name: 'b:1',
              stateStr: 'SECONDARY',
              health: 1,
              pingMs: 2,
              optimeDate: new Date('2026-01-01T00:00:06Z')
            },
            { name: 'c:1', stateStr: 'ARBITER', health: 0 }
          ]
        })
      }
    )
    expect(snapshot.topology).toBe('replicaSet')
    expect(snapshot.setName).toBe('rs0')
    expect(snapshot.sampledAt).toBe('2026-01-01T00:00:00.000Z')
    expect(snapshot.connections).toEqual({ current: 5, available: 95, active: 2 })
    expect(snapshot.memory).toEqual({ residentMb: 512, virtualMb: 1024 })
    expect(snapshot.cache).toEqual({ bytesInCache: 100, maxBytes: 1000, dirtyBytes: 7 })
    expect(snapshot.opcounters.getmore).toBe(5)
    const members = snapshot.replication?.available ? snapshot.replication.members : []
    expect(members).toEqual([
      { name: 'a:1', state: 'PRIMARY', health: 1, self: true, optime: primaryTime.toISOString() },
      {
        name: 'b:1',
        state: 'SECONDARY',
        health: 1,
        self: false,
        optime: '2026-01-01T00:00:06.000Z',
        lagSeconds: 4,
        pingMs: 2
      },
      { name: 'c:1', state: 'ARBITER', health: 0, self: false }
    ])
    expect(parseServerStatus({ process: 'mongos' }, { msg: 'isdbgrid' }).topology).toBe('sharded')
    expect(processName('C:\\bin\\mongod-x64-win32-8.0.exe')).toBe('mongod')
    expect(processName('/usr/bin/mongos')).toBe('mongos')
    expect(escapeTypeKeys({ m: { $regex: 1, $and: 2 }, l: [{ $date: 3 }] })).toEqual({
      m: { '\uFF04regex': 1, $and: 2 },
      l: [{ '\uFF04date': 3 }]
    })
  })
})

describe('currentOp and killOp', () => {
  it('lists a long operation and kills it', async () => {
    const collection = env.client.db(DB).collection('slow')
    await collection.insertMany(Array.from({ length: 50 }, (_, i) => ({ i })))
    // A second client, so that the slow find does not share the service's pool.
    const other = await MongoClient.connect(env.server.getUri(), { appName: 'slow-test' })
    try {
      const slow = other
        .db(DB)
        .collection('slow')
        .find({ $where: 'sleep(200) || true' })
        .toArray()
        .then(
          () => 'finished',
          () => 'killed'
        )
      const op = await waitFor(async () => {
        const { ops, allUsers } = await service.currentOp({
          connectionId: TEST_CONNECTION_ID,
          includeIdle: false
        })
        expect(allUsers).toBe(true)
        return ops.find((o) => o.ns === `${DB}.slow` && o.appName === 'slow-test')
      })
      expect(op.type).toBe('query')
      expect(op.active).toBe(true)
      // The plan summary appears once the plan is chosen.
      if (op.planSummary !== undefined) expect(op.planSummary).toContain('COLLSCAN')
      expect(op.client).toBeTypeOf('string')
      expect(op.command && fromIpc<Document>(op.command)).toHaveProperty('find', 'slow')
      expect(op.opidText).toBe(String(fromIpc(op.opid)))

      // Typed confirmation: the op id must be typed.
      setTypedConfirmation(true)
      await expect(
        service.killOp({ connectionId: TEST_CONNECTION_ID, opid: op.opid, confirmName: 'nope' })
      ).rejects.toMatchObject({ code: SERVER_STATUS_ERROR_CODES.confirmationRequired })
      await service.killOp({
        connectionId: TEST_CONNECTION_ID,
        opid: op.opid,
        confirmName: op.opidText
      })
      setTypedConfirmation(false)

      expect(await slow).toBe('killed')
      const after = await service.currentOp({
        connectionId: TEST_CONNECTION_ID,
        includeIdle: false
      })
      expect(after.ops.some((o) => o.opidText === op.opidText)).toBe(false)
    } finally {
      setTypedConfirmation(false)
      await other.close()
    }
  }, 30_000)

  it('leaves out its own $currentOp and includes idle connections on request', async () => {
    const active = await service.currentOp({ connectionId: TEST_CONNECTION_ID, includeIdle: false })
    expect(
      active.ops.some((o) => {
        const command = o.command ? fromIpc<Document>(o.command) : {}
        return Array.isArray(command.pipeline) && '$currentOp' in (command.pipeline[0] ?? {})
      })
    ).toBe(false)
    const all = await service.currentOp({ connectionId: TEST_CONNECTION_ID, includeIdle: true })
    expect(all.ops.length).toBeGreaterThan(active.ops.length)
    expect(all.ops.some((o) => !o.active)).toBe(true)
  })

  it('rejects invalid op ids', async () => {
    await expect(
      service.killOp({ connectionId: TEST_CONNECTION_ID, opid: toIpc(1.5) })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
  })
})

describe('current operation entries', () => {
  it('takes the query of a getMore from its originating command', () => {
    const entry = toCurrentOpEntry({
      opid: 7,
      op: 'getmore',
      ns: 'shop.orders',
      active: true,
      command: { getMore: 1, collection: 'orders' },
      originatingCommand: { find: 'orders', filter: { a: 1 } }
    })
    const command = fromIpc<Document>(entry.command!)
    expect(command.find).toBe('orders')
    expect(command).not.toHaveProperty('getMore')
    expect(entry.opidText).toBe('7')
  })
})
