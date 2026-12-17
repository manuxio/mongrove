import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { fromIpc } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  FakeClientProvider,
  startTestServer,
  TEST_CONNECTION_ID,
  type TestServer
} from '../query/test-support'
import { compressionOf, compressorOf, StatsService, sumStorageStats } from './stats-service'

let env: TestServer
let service: StatsService

const DB = 'statsdb'

beforeAll(async () => {
  env = await startTestServer()
  service = new StatsService(env.provider)
  const db = env.client.db(DB)
  await db
    .collection('orders')
    .insertMany(Array.from({ length: 200 }, (_, i) => ({ n: i, status: i % 2 ? 'open' : 'paid' })))
  await db.collection('orders').createIndex({ status: 1 })
  await db.createCollection('log', { capped: true, size: 1_000_000, max: 100 })
  await db.collection('log').insertOne({ at: new Date() })
  await db.createCollection('people', {
    validator: { $jsonSchema: { required: ['name'] } },
    validationLevel: 'moderate',
    validationAction: 'warn'
  })
  await db.createCollection('openOrders', {
    viewOn: 'orders',
    pipeline: [{ $match: { status: 'open' } }]
  })
})

afterAll(async () => {
  await env?.stop()
})

const ref = { connectionId: TEST_CONNECTION_ID, database: DB }

describe('StatsService.database', () => {
  it('returns dbStats totals and one row per collection, views without storage', async () => {
    const stats = await service.database(ref)
    // dbStats counts system.views too.
    expect(stats.summary).toMatchObject({ views: 1 })
    expect(stats.summary?.objects).toBeGreaterThanOrEqual(201)
    expect(stats.summary?.dataSize).toBeGreaterThan(0)
    expect(stats.summary?.indexes).toBeGreaterThanOrEqual(4)
    expect(stats.collections.map((c) => c.name)).toEqual([
      'log',
      'openOrders',
      'orders',
      'people',
      'system.views'
    ])
    const orders = stats.collections.find((c) => c.name === 'orders')
    expect(orders?.storage).toMatchObject({ count: 200, nindexes: 2 })
    expect(orders?.storage?.size).toBeGreaterThan(0)
    expect(orders?.storage?.totalIndexSize).toBeGreaterThan(0)
    const view = stats.collections.find((c) => c.name === 'openOrders')
    expect(view).toEqual({ name: 'openOrders', type: 'view' })
    expect(stats.truncated).toBe(false)
    expect(stats.totalCollections).toBe(5)
    expect(Date.parse(stats.fetchedAt)).not.toBeNaN()
  })

  it('answers for a database that does not exist with zero totals', async () => {
    const stats = await service.database({ ...ref, database: 'nothing-here' })
    expect(stats.summary).toMatchObject({ objects: 0, collections: 0 })
    expect(stats.collections).toEqual([])
  })

  it('fails when the connection is not open', async () => {
    await expect(service.database({ ...ref, connectionId: 'other' })).rejects.toMatchObject({
      code: 'errors:connection.notConnected'
    })
  })
})

describe('StatsService.collection', () => {
  it('returns storage, per-index sizes and no validation for a plain collection', async () => {
    const stats = await service.collection({ ...ref, collection: 'orders' })
    expect(stats).toMatchObject({ exists: true, type: 'collection' })
    expect(stats.storage).toMatchObject({ count: 200, capped: false, shards: 1, nindexes: 2 })
    expect(stats.options?.validator).toBeUndefined()
    expect(stats.indexes?.map((i) => i.name)).toEqual(['_id_', 'status_1'])
    expect(stats.indexes?.every((i) => (i.size ?? 0) > 0)).toBe(true)
    expect(Object.keys(fromIpc<object>(stats.indexes?.[1]?.key as never))).toEqual(['status'])
  })

  it('reports capped limits', async () => {
    const stats = await service.collection({ ...ref, collection: 'log' })
    expect(stats.options).toMatchObject({ capped: true, max: 100 })
    expect(stats.storage?.capped).toBe(true)
    expect(stats.storage?.maxSize).toBeGreaterThan(0)
  })

  it('reports validation rules as canonical EJSON', async () => {
    const stats = await service.collection({ ...ref, collection: 'people' })
    expect(stats.options).toMatchObject({ validationLevel: 'moderate', validationAction: 'warn' })
    expect(fromIpc(stats.options?.validator as never)).toEqual({
      $jsonSchema: { required: ['name'] }
    })
  })

  it('describes a view without storage', async () => {
    const stats = await service.collection({ ...ref, collection: 'openOrders' })
    expect(stats).toMatchObject({ type: 'view', options: { viewOn: 'orders' } })
    expect(stats.storage).toBeUndefined()
    expect(stats.indexes).toBeUndefined()
    expect(fromIpc(stats.options?.pipeline as never)).toEqual([{ $match: { status: 'open' } }])
  })

  it('says when the collection does not exist', async () => {
    const stats = await service.collection({ ...ref, collection: 'ghost' })
    expect(stats).toMatchObject({ exists: false, type: null })
  })
})

describe('storage helpers', () => {
  it('sums shards and reads the compressor', () => {
    const totals = sumStorageStats([
      {
        storageStats: {
          count: 10,
          size: 1000,
          storageSize: 400,
          freeStorageSize: 100,
          nindexes: 2,
          totalIndexSize: 50,
          indexSizes: { _id_: 30, a_1: 20 },
          wiredTiger: { creationString: 'access_pattern_hint=none,block_compressor=zstd,x=1' }
        }
      },
      {
        storageStats: {
          count: 30,
          size: 3000,
          storageSize: 1200,
          nindexes: 2,
          totalIndexSize: 70,
          indexSizes: { _id_: 40, a_1: 30 }
        }
      }
    ])
    expect(totals).toMatchObject({
      count: 40,
      size: 4000,
      storageSize: 1600,
      freeStorageSize: 100,
      totalIndexSize: 120,
      avgObjSize: 100,
      shards: 2,
      compressor: 'zstd'
    })
    expect(totals.indexSizes.get('_id_')).toBe(70)
    expect(compressionOf(totals)).toEqual({ compressor: 'zstd', ratio: 4000 / 1500 })
  })

  it('has no compression without WiredTiger statistics', () => {
    expect(compressionOf(sumStorageStats([{ storageStats: { size: 1, storageSize: 1 } }]))).toBe(
      undefined
    )
    expect(compressorOf('block_compressor=,other=1')).toBe('')
    expect(compressorOf(undefined)).toBeUndefined()
  })
})

describe('StatsService with a user without the statistics privileges', () => {
  let server: MongoMemoryServer | undefined
  let client: MongoClient | undefined
  let restricted: StatsService

  beforeAll(async () => {
    server = await MongoMemoryServer.create({
      auth: { enable: true, customRootName: 'root', customRootPwd: 'root-pw' }
    })
    const root = await MongoClient.connect(server.getUri(), {
      auth: { username: 'root', password: 'root-pw' },
      authSource: 'admin'
    })
    await root
      .db('shop')
      .collection('items')
      .insertMany([{ a: 1 }, { a: 2 }])
    await root.db('admin').command({
      createRole: 'findOnly',
      privileges: [
        {
          resource: { db: 'shop', collection: '' },
          actions: ['find', 'listCollections', 'listIndexes']
        }
      ],
      roles: []
    })
    await root.db('admin').command({
      createUser: 'reader',
      pwd: 'reader-pw',
      roles: [{ role: 'findOnly', db: 'admin' }]
    })
    await root.close()
    client = await MongoClient.connect(server.getUri(), {
      auth: { username: 'reader', password: 'reader-pw' },
      authSource: 'admin'
    })
    restricted = new StatsService(new FakeClientProvider(client))
  })

  afterAll(async () => {
    await client?.close()
    await server?.stop()
  })

  it('returns the rows it can read and marks the refused parts', async () => {
    const stats = await restricted.database({ connectionId: TEST_CONNECTION_ID, database: 'shop' })
    expect(stats.summary).toBeNull()
    expect(stats.summaryError?.code).toBe(QUERY_ERROR_CODES.notAuthorized)
    expect(stats.collections).toHaveLength(1)
    expect(stats.collections[0]).toMatchObject({
      name: 'items',
      error: { code: QUERY_ERROR_CODES.notAuthorized }
    })
  })

  it('marks the storage as refused for a collection and still lists its indexes', async () => {
    const stats = await restricted.collection({
      connectionId: TEST_CONNECTION_ID,
      database: 'shop',
      collection: 'items'
    })
    expect(stats).toMatchObject({ exists: true, type: 'collection' })
    expect(stats.storageError?.code).toBe(QUERY_ERROR_CODES.notAuthorized)
    expect(stats.indexes?.map((i) => i.name)).toEqual(['_id_'])
    expect(stats.indexes?.[0]?.size).toBeUndefined()
  })

  it('fails as a whole when nothing of a collection can be read', async () => {
    await expect(
      restricted.collection({
        connectionId: TEST_CONNECTION_ID,
        database: 'secret',
        collection: 'keys'
      })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.notAuthorized })
  })
})
