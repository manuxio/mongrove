import { Int32, MongoClient } from 'mongodb'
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
import { ExplorerService } from './explorer-service'

let env: TestServer
let explorer: ExplorerService

beforeAll(async () => {
  env = await startTestServer()
  explorer = new ExplorerService(env.provider)
  const shop = env.client.db('shop')
  await shop.collection('orders').insertMany([{ total: 5 }, { total: 50 }])
  await shop.collection('Customers').insertOne({ name: 'Ann' })
  await shop.collection('customers2').insertOne({ name: 'Bob' })
  await shop.createCollection('bigOrders', {
    viewOn: 'orders',
    pipeline: [{ $match: { total: { $gt: 10 } } }]
  })
  await shop.createCollection('metrics', { timeseries: { timeField: 't' } })
  for (const name of ['fs.files', 'fs.chunks', 'photos.files', 'photos.chunks', 'lonely.files']) {
    await shop.createCollection(name)
  }
  await env.client.db('alpha').collection('x').insertOne({ a: 1 })

  const orders = shop.collection('orders')
  await orders.createIndex({ total: -1 }, { name: 'total_desc', unique: true })
  await orders.createIndex({ createdAt: 1 }, { expireAfterSeconds: 3600 })
  await orders.createIndex({ code: 1 }, { sparse: true, hidden: true })
  await orders.createIndex(
    { status: 1 },
    { partialFilterExpression: { total: { $gt: 10 } }, name: 'status_partial' }
  )
})

afterAll(async () => {
  await env?.stop()
})

describe('ExplorerService.listDatabases', () => {
  it('lists the databases sorted by name with their sizes', async () => {
    const databases = await explorer.listDatabases(TEST_CONNECTION_ID)
    const names = databases.map((db) => db.name)
    expect(names).toEqual([...names].sort())
    expect(names).toEqual(expect.arrayContaining(['admin', 'alpha', 'shop']))
    const shop = databases.find((db) => db.name === 'shop')
    expect(typeof shop?.sizeOnDisk).toBe('number')
    expect(shop?.empty).toBe(false)
  })

  it('propagates the not-connected error', async () => {
    await expect(explorer.listDatabases('other')).rejects.toMatchObject({
      code: 'errors:connection.notConnected'
    })
  })
})

describe('ExplorerService.databaseContents', () => {
  it('splits collections, views, GridFS buckets and system collections', async () => {
    const contents = await explorer.databaseContents(TEST_CONNECTION_ID, 'shop')
    expect(contents.gridFsBuckets).toEqual(['fs', 'photos'])
    expect(contents.collections).toEqual([
      { name: 'bigOrders', type: 'view', viewOn: 'orders' },
      { name: 'Customers', type: 'collection' },
      { name: 'customers2', type: 'collection' },
      { name: 'lonely.files', type: 'collection' },
      { name: 'metrics', type: 'timeseries' },
      { name: 'orders', type: 'collection' }
    ])
    const systemNames = contents.system.map((c) => c.name)
    expect(systemNames).toContain('system.views')
    expect(systemNames.every((name) => name.startsWith('system.'))).toBe(true)
  })

  it('returns empty lists for a database that does not exist', async () => {
    expect(await explorer.databaseContents(TEST_CONNECTION_ID, 'nothing-here')).toEqual({
      collections: [],
      gridFsBuckets: [],
      system: []
    })
  })
})

describe('ExplorerService.listIndexes', () => {
  it('describes keys and options', async () => {
    const indexes = await explorer.listIndexes({
      connectionId: TEST_CONNECTION_ID,
      database: 'shop',
      collection: 'orders'
    })
    const byName = new Map(indexes.map((index) => [index.name, index]))
    expect([...byName.keys()].sort()).toEqual(
      ['_id_', 'code_1', 'createdAt_1', 'status_partial', 'total_desc'].sort()
    )
    expect(byName.get('total_desc')!.key).toEqual({ total: { $numberInt: '-1' } })
    expect(byName.get('total_desc')).toMatchObject({ unique: true, sparse: false, hidden: false })
    expect(byName.get('code_1')).toMatchObject({ sparse: true, hidden: true, unique: false })
    expect(byName.get('createdAt_1')?.expireAfterSeconds).toBe(3600)
    const partial = byName.get('status_partial')!.partialFilterExpression
    expect(partial && fromIpc(partial)).toEqual({ total: { $gt: new Int32(10) } })
    expect(byName.get('_id_')?.partialFilterExpression).toBeUndefined()
  })

  it('returns [] for views and missing collections', async () => {
    for (const collection of ['bigOrders', 'missing']) {
      expect(
        await explorer.listIndexes({
          connectionId: TEST_CONNECTION_ID,
          database: 'shop',
          collection
        })
      ).toEqual([])
    }
  })
})

describe('ExplorerService.estimatedCount', () => {
  const ref = (collection: string) => ({
    connectionId: TEST_CONNECTION_ID,
    database: 'shop',
    collection
  })

  it('counts the documents of a collection', async () => {
    expect(await explorer.estimatedCount(ref('orders'))).toBe(2)
  })

  it('returns null for views and missing collections', async () => {
    expect(await explorer.estimatedCount(ref('bigOrders'))).toBeNull()
    expect(await explorer.estimatedCount(ref('missing'))).toBeNull()
  })
})

describe('ExplorerService with a user without listDatabases privilege', () => {
  let server: MongoMemoryServer | undefined
  let client: MongoClient | undefined

  afterAll(async () => {
    await client?.close()
    await server?.stop()
  })

  it('falls back to the authorized databases', async () => {
    server = await MongoMemoryServer.create({
      auth: {
        enable: true,
        customRootName: 'root',
        customRootPwd: 'root-pw',
        extraUsers: [
          {
            createUser: 'reader',
            pwd: 'reader-pw',
            roles: [{ role: 'read', db: 'sales' }],
            database: 'admin'
          }
        ]
      }
    })
    const root = await MongoClient.connect(server.getUri(), {
      auth: { username: 'root', password: 'root-pw' }
    })
    await root.db('sales').collection('deals').insertOne({ a: 1 })
    await root.db('secret').collection('keys').insertOne({ a: 1 })
    await root.close()

    client = await MongoClient.connect(server.getUri(), {
      auth: { username: 'reader', password: 'reader-pw' },
      authSource: 'admin'
    })
    const restricted = new ExplorerService(new FakeClientProvider(client))
    const databases = await restricted.listDatabases(TEST_CONNECTION_ID)
    // Recent servers answer with the authorized databases themselves; older ones reject the
    // command and the service retries with nameOnly + authorizedDatabases.
    expect(databases.map((db) => db.name)).toEqual(['sales'])
    const contents = await restricted.databaseContents(TEST_CONNECTION_ID, 'sales')
    expect(contents.collections).toEqual([{ name: 'deals', type: 'collection' }])
    await expect(restricted.databaseContents(TEST_CONNECTION_ID, 'secret')).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.notAuthorized
    })
    await expect(
      restricted.listIndexes({
        connectionId: TEST_CONNECTION_ID,
        database: 'secret',
        collection: 'keys'
      })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.notAuthorized })
  })
})
