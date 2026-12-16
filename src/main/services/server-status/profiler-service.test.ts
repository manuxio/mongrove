import { Int32, type Document } from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { SERVER_STATUS_ERROR_CODES } from '@shared/types/server-status'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { ProfilerService } from './profiler-service'

const DB = 'profdb'
const ref = { connectionId: TEST_CONNECTION_ID, database: DB }

let env: TestServer
let service: ProfilerService

function setTypedConfirmation(on: boolean): void {
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: on }
  }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new ProfilerService(env.provider)
  await env.client
    .db(DB)
    .collection('orders')
    .insertMany(Array.from({ length: 30 }, (_, i) => ({ i, status: i % 3 === 0 ? 'new' : 'old' })))
  await env.client.db(DB).collection('other').insertOne({ x: 1 })
})

afterAll(async () => {
  await env.client.db(DB).command({ profile: 0 })
  await env.stop()
})

describe('profiler', () => {
  it('is off by default and has no slow queries', async () => {
    const status = await service.status(ref)
    expect(status).toMatchObject({ level: 0, sampleRate: 1, hasFilter: false, mongos: false })
    expect(status.slowms).toBeTypeOf('number')
    expect(await service.slowQueries({ ...ref, sort: 'millis', limit: 10 })).toEqual({
      entries: []
    })
  })

  it('changes the level and lists the profiled operations', async () => {
    const status = await service.setLevel({ ...ref, level: 2, slowms: 50 })
    expect(status).toMatchObject({ level: 2, slowms: 50 })

    await env.client.db(DB).collection('orders').find({ status: 'new' }).sort({ i: -1 }).toArray()
    await env.client
      .db(DB)
      .collection('orders')
      .find({ $where: 'sleep(30) || true', i: { $lt: 2 } })
      .toArray()
    await env.client.db(DB).collection('other').find({ x: 1 }).toArray()

    const { entries } = await service.slowQueries({ ...ref, sort: 'millis', limit: 100 })
    const find = entries.find(
      (e) => e.ns === `${DB}.orders` && e.command && fromIpc<Document>(e.command).sort
    )
    expect(find).toBeDefined()
    expect(find?.op).toBe('query')
    expect(find?.planSummary).toBe('COLLSCAN')
    expect(find?.docsExamined).toBe(30)
    expect(find?.nreturned).toBe(10)
    expect(Number.isNaN(Date.parse(find?.ts ?? ''))).toBe(false)
    const command = fromIpc<Document>(find?.command ?? ({} as never))
    // BSON types are kept: numbers come back as Int32.
    expect(command).toMatchObject({ find: 'orders', filter: { status: 'new' } })
    expect(command.sort).toEqual({ i: new Int32(-1) })
    expect(fromIpc<Document>(find?.raw ?? ({} as never))).toHaveProperty('millis')

    // Slowest first.
    const millis = entries.map((e) => e.millis)
    expect(millis).toEqual([...millis].sort((a, b) => b - a))
    expect(entries[0]?.millis).toBeGreaterThanOrEqual(50)

    const filtered = await service.slowQueries({
      ...ref,
      collection: 'other',
      op: 'query',
      sort: 'ts',
      limit: 100
    })
    expect(filtered.entries.length).toBeGreaterThan(0)
    expect(filtered.entries.every((e) => e.ns === `${DB}.other` && e.op === 'query')).toBe(true)

    const slow = await service.slowQueries({ ...ref, minMillis: 50, sort: 'ts', limit: 100 })
    expect(slow.entries.length).toBeGreaterThan(0)
    expect(slow.entries.every((e) => e.millis >= 50)).toBe(true)

    const limited = await service.slowQueries({ ...ref, sort: 'ts', limit: 1 })
    expect(limited.entries).toHaveLength(1)

    expect(await service.setLevel({ ...ref, level: 0, slowms: 100 })).toMatchObject({
      level: 0,
      slowms: 100
    })
  }, 30_000)

  it('asks for the typed database name on protected connections', async () => {
    setTypedConfirmation(true)
    try {
      await expect(
        service.setLevel({ ...ref, level: 1, slowms: 100, confirmName: 'wrong' })
      ).rejects.toMatchObject({ code: SERVER_STATUS_ERROR_CODES.confirmationRequired })
      expect((await service.status(ref)).level).toBe(0)
      await service.setLevel({ ...ref, level: 1, slowms: 100, confirmName: DB })
      expect((await service.status(ref)).level).toBe(1)
      await service.setLevel({ ...ref, level: 0, slowms: 100, confirmName: DB })
    } finally {
      setTypedConfirmation(false)
    }
  })

  it('validates level and slowms', async () => {
    await expect(
      service.setLevel({ ...ref, level: 3 as never, slowms: 100 })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
    await expect(service.setLevel({ ...ref, level: 1, slowms: -1 })).rejects.toMatchObject({
      code: 'errors:ipc.invalidRequest'
    })
  })
})
