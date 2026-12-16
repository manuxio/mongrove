import { Int32, type Collection, type Document } from 'mongodb'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { INDEX_ERROR_CODES, type CreateIndexRequest } from '@shared/types/indexes'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { IndexService } from './index-service'

const DB = 'idxdb'

let env: TestServer
let service: IndexService
let collection: Collection
let collectionName: string
let counter = 0

const ref = (): { connectionId: string; database: string; collection: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: DB,
  collection: collectionName
})

function createRequest(
  keys: Document,
  options: CreateIndexRequest['options'] = {}
): CreateIndexRequest {
  return { ...ref(), keys: toIpc(keys), options }
}

/** The collection's index specifications as stored. */
async function listed(): Promise<Document[]> {
  return (await collection.listIndexes().toArray()) as Document[]
}

function setTypedConfirmation(on: boolean): void {
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: on }
  }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new IndexService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(async () => {
  collectionName = `items${++counter}`
  collection = env.client.db(DB).collection(collectionName)
  await collection.insertMany([
    { a: 1, b: 'x', at: new Date() },
    { a: 2, b: 'y', at: new Date() }
  ])
  setTypedConfirmation(false)
})

describe('list', () => {
  it('lists the indexes with options, spec, size and usage', async () => {
    await collection.createIndex({ a: 1 }, { unique: true, name: 'a_unique' })
    await collection.createIndex({ at: 1 }, { expireAfterSeconds: 3600 })
    await collection.createIndex(
      { b: -1 },
      { hidden: true, partialFilterExpression: { a: { $gt: 0 } } }
    )
    await collection.find({ a: 1 }).toArray()

    const { indexes, usageAvailable, sizeAvailable } = await service.list(ref())
    expect(usageAvailable).toBe(true)
    expect(sizeAvailable).toBe(true)
    expect(indexes.map((i) => i.name)).toEqual(['_id_', 'a_unique', 'at_1', 'b_-1'])

    const [id, unique, ttl, partial] = indexes
    expect(id?.size).toBeGreaterThan(0)
    expect(id?.usage?.ops).toBeTypeOf('number')
    expect(Number.isNaN(Date.parse(id?.usage?.since ?? ''))).toBe(false)

    expect(unique?.unique).toBe(true)
    expect(unique?.usage?.ops).toBeGreaterThanOrEqual(1)
    expect(ttl?.expireAfterSeconds).toBe(3600)
    expect(partial).toMatchObject({ sparse: false, hidden: true, unique: false })
    expect(fromIpc(partial!.partialFilterExpression!)).toEqual({ a: { $gt: new Int32(0) } })
  })

  it('keeps the BSON types of keys and specs (canonical EJSON)', async () => {
    await collection.createIndex({ a: 1, b: -1 })
    const { indexes } = await service.list(ref())
    const compound = indexes.find((i) => i.name === 'a_1_b_-1')
    expect(compound?.key).toEqual({ a: { $numberInt: '1' }, b: { $numberInt: '-1' } })
    expect(compound?.spec).toMatchObject({ name: 'a_1_b_-1', v: { $numberInt: '2' } })
  })

  it('returns no indexes for a missing collection or a view', async () => {
    expect(await service.list({ ...ref(), collection: 'does-not-exist' })).toEqual({
      indexes: [],
      usageAvailable: false,
      sizeAvailable: false
    })
    await env.client.db(DB).createCollection(`${collectionName}_view`, {
      viewOn: collectionName,
      pipeline: []
    })
    const view = await service.list({ ...ref(), collection: `${collectionName}_view` })
    expect(view.indexes).toEqual([])
  })
})

describe('create', () => {
  it('creates an index with options and returns its name', async () => {
    const result = await service.create(
      createRequest(
        { b: 1 },
        {
          name: 'by_b',
          unique: true,
          hidden: true,
          partialFilterExpression: toIpc({ a: { $gte: 1 } })
        }
      )
    )
    expect(result).toEqual({ name: 'by_b' })
    const created = (await listed()).find((i) => i.name === 'by_b')
    expect(created).toMatchObject({
      key: { b: 1 },
      unique: true,
      hidden: true,
      partialFilterExpression: { a: { $gte: 1 } }
    })
  })

  it('creates a TTL index with the default name', async () => {
    expect(await service.create(createRequest({ at: 1 }, { expireAfterSeconds: 60 }))).toEqual({
      name: 'at_1'
    })
    const created = (await listed()).find((i) => i.name === 'at_1')
    expect(created?.expireAfterSeconds).toBe(60)
  })

  it('creates a sparse index', async () => {
    await service.create(createRequest({ b: 1 }, { sparse: true }))
    const created = (await listed()).find((i) => i.name === 'b_1')
    expect(created?.sparse).toBe(true)
  })

  it('reports a unique index that cannot be built', async () => {
    await collection.insertOne({ a: 1 })
    await expect(service.create(createRequest({ a: 1 }, { unique: true }))).rejects.toMatchObject({
      code: INDEX_ERROR_CODES.buildFailed
    })
  })

  it('reports an existing index with the same name and other keys', async () => {
    await collection.createIndex({ a: 1 }, { name: 'same' })
    await expect(service.create(createRequest({ b: 1 }, { name: 'same' }))).rejects.toMatchObject({
      code: INDEX_ERROR_CODES.conflict
    })
  })

  it('rejects empty keys and invalid payloads', async () => {
    await expect(service.create(createRequest({}))).rejects.toMatchObject({
      code: IPC_ERROR_CODES.invalidRequest
    })
    await expect(service.create({ ...ref(), keys: toIpc([1]), options: {} })).rejects.toMatchObject(
      { code: IPC_ERROR_CODES.invalidRequest }
    )
    await expect(
      service.create(createRequest({ a: 1 }, { expireAfterSeconds: -1 }))
    ).rejects.toMatchObject({ code: IPC_ERROR_CODES.invalidRequest })
  })

  it('reports invalid keys refused by the server', async () => {
    await expect(service.create(createRequest({ a: 'nope' }))).rejects.toMatchObject({
      code: 'errors:query.server'
    })
  })
})

describe('drop', () => {
  it('drops an index', async () => {
    await collection.createIndex({ a: 1 })
    await service.drop({ ...ref(), name: 'a_1' })
    const names = (await listed()).map((i) => String(i.name))
    expect(names).toEqual(['_id_'])
  })

  it('refuses the _id index', async () => {
    await expect(service.drop({ ...ref(), name: '_id_' })).rejects.toMatchObject({
      code: INDEX_ERROR_CODES.idIndex
    })
  })

  it('requires the typed collection name when the connection asks for it', async () => {
    setTypedConfirmation(true)
    await collection.createIndex({ a: 1 })
    await expect(service.drop({ ...ref(), name: 'a_1' })).rejects.toMatchObject({
      code: INDEX_ERROR_CODES.confirmationRequired
    })
    await expect(
      service.drop({ ...ref(), name: 'a_1', confirmName: 'wrong' })
    ).rejects.toMatchObject({ code: INDEX_ERROR_CODES.confirmationRequired })
    await service.drop({ ...ref(), name: 'a_1', confirmName: collectionName })
    expect((await listed()).map((i) => String(i.name))).toEqual(['_id_'])
  })

  it('uses the typed confirmation option when given', async () => {
    const strict = new IndexService(env.provider, { typedConfirmationRequired: () => true })
    await collection.createIndex({ a: 1 })
    await expect(strict.drop({ ...ref(), name: 'a_1' })).rejects.toMatchObject({
      code: INDEX_ERROR_CODES.confirmationRequired
    })
  })
})

describe('setHidden', () => {
  it('hides and unhides an index', async () => {
    await collection.createIndex({ a: 1 })
    await service.setHidden({ ...ref(), name: 'a_1', hidden: true })
    let listed = await service.list(ref())
    expect(listed.indexes.find((i) => i.name === 'a_1')?.hidden).toBe(true)
    await service.setHidden({ ...ref(), name: 'a_1', hidden: false })
    listed = await service.list(ref())
    expect(listed.indexes.find((i) => i.name === 'a_1')?.hidden).toBe(false)
  })

  it('refuses the _id index and unknown names', async () => {
    await expect(service.setHidden({ ...ref(), name: '_id_', hidden: true })).rejects.toMatchObject(
      { code: INDEX_ERROR_CODES.idIndex }
    )
    await expect(
      service.setHidden({ ...ref(), name: 'missing', hidden: true })
    ).rejects.toMatchObject({ code: INDEX_ERROR_CODES.notFound })
  })
})
