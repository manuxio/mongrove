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
    expect(indexes.map((i): unknown => i.name)).toEqual(['_id_', 'a_unique', 'at_1', 'b_-1'])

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
      sizeAvailable: false,
      builds: [],
      buildsAvailable: false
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

  it('creates text indexes with weights and default language, collation, wildcard projection', async () => {
    await service.create(
      createRequest(
        { title: 'text', body: 'text' },
        { weights: toIpc({ title: 10 }), defaultLanguage: 'italian', name: 'search' }
      )
    )
    await service.create(
      createRequest({ b: 1 }, { collation: toIpc({ locale: 'en', strength: 2 }), name: 'b_ci' })
    )
    await service.create(
      createRequest({ '$**': 1 }, { wildcardProjection: toIpc({ secret: 0 }), name: 'wild' })
    )
    const byName = new Map((await listed()).map((spec) => [spec.name, spec]))
    expect(byName.get('search')).toMatchObject({
      weights: { title: 10, body: 1 },
      default_language: 'italian'
    })
    expect(byName.get('b_ci')?.collation).toMatchObject({ locale: 'en', strength: 2 })
    expect(byName.get('wild')?.wildcardProjection).toEqual({ secret: 0 })
    const { indexes } = await service.list(ref())
    expect(fromIpc(indexes.find((i) => i.name === 'search')!.spec)).toMatchObject({
      default_language: 'italian'
    })
  })

  it('refuses invalid advanced options with the server message', async () => {
    await expect(
      service.create(createRequest({ b: 1 }, { collation: toIpc({ strength: 2 }) }))
    ).rejects.toBeInstanceOf(Error)
    await expect(
      service.create(createRequest({ b: 1 }, { collation: toIpc([1]) as never }))
    ).rejects.toMatchObject({ code: IPC_ERROR_CODES.invalidRequest })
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

/*
 * Builds in progress: a fail point (test commands enabled) holds the build after it
 * started, so it can be listed and cancelled deterministically.
 */
describe('index builds in progress', () => {
  let held: TestServer
  let heldService: IndexService
  let heldCollection: Collection
  /** The names of the held collection's indexes. */
  const heldNames = async (): Promise<unknown[]> =>
    ((await heldCollection.listIndexes().toArray()) as Document[]).map((i): unknown => i.name)
  const heldRef = { connectionId: TEST_CONNECTION_ID, database: 'builds', collection: 'items' }

  const failPoint = (mode: 'alwaysOn' | 'off'): Promise<Document> =>
    held.client.db('admin').command({ configureFailPoint: 'hangAfterStartingIndexBuild', mode })

  /** Waits until `$currentOp` shows the build. */
  async function waitForBuild(): Promise<void> {
    for (let i = 0; i < 100; i++) {
      if ((await heldService.list(heldRef)).builds.length > 0) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('the build never showed up')
  }

  beforeAll(async () => {
    held = await startTestServer({ args: ['--setParameter', 'enableTestCommands=1'] })
    heldService = new IndexService(held.provider)
    heldCollection = held.client.db('builds').collection('items')
    await heldCollection.insertMany(Array.from({ length: 200 }, (_, i) => ({ i, t: `w${i}` })))
  })

  afterAll(async () => {
    await held.stop()
  })

  beforeEach(() => {
    held.provider.config = {
      ...held.provider.config,
      appearance: { ...held.provider.config.appearance, typedConfirmation: false }
    }
  })

  it('lists a build in progress and cancels it without leaving the index', async () => {
    await failPoint('alwaysOn')
    const building = heldCollection
      .createIndexes([
        { key: { i: 1 }, name: 'i_1' },
        { key: { t: 1 }, name: 't_1' }
      ])
      .then(
        () => 'created',
        (error: unknown) => error
      )
    try {
      await waitForBuild()
      const { builds, buildsAvailable, indexes } = await heldService.list(heldRef)
      expect(buildsAvailable).toBe(true)
      // The coordinator and the client's command are one build.
      expect(builds).toHaveLength(1)
      expect(builds[0]?.indexes.sort()).toEqual(['i_1', 't_1'])
      expect(builds[0]?.keys.map((key) => fromIpc(key))).toEqual([
        { i: new Int32(1) },
        { t: new Int32(1) }
      ])
      // Listed (on servers that list unfinished indexes) as building.
      for (const index of indexes.filter((i) => i.name !== '_id_')) {
        expect(index.building).toBe(true)
      }

      // Part of a build is not a build: nothing is killed.
      await expect(heldService.cancelBuild({ ...heldRef, indexes: ['i_1'] })).rejects.toMatchObject(
        { code: INDEX_ERROR_CODES.buildNotFound }
      )

      await heldService.cancelBuild({ ...heldRef, indexes: ['t_1', 'i_1'] })
      const outcome = await building
      expect(outcome).not.toBe('created')
      expect(await heldNames()).toEqual(['_id_'])
      expect((await heldService.list(heldRef)).builds).toEqual([])
    } finally {
      await failPoint('off')
      await building
    }
  })

  it('needs the typed confirmation and reports a build that already ended', async () => {
    held.provider.config = {
      ...held.provider.config,
      appearance: { ...held.provider.config.appearance, typedConfirmation: true }
    }
    await expect(
      heldService.cancelBuild({ ...heldRef, indexes: ['x_1'], confirmName: 'wrong' })
    ).rejects.toMatchObject({ code: INDEX_ERROR_CODES.confirmationRequired })
    // A finished build is never dropped: the index stays.
    await heldCollection.createIndex({ i: -1 }, { name: 'done' })
    await expect(
      heldService.cancelBuild({ ...heldRef, indexes: ['done'], confirmName: 'items' })
    ).rejects.toMatchObject({ code: INDEX_ERROR_CODES.buildNotFound })
    expect(await heldNames()).toContain('done')
    await expect(
      heldService.cancelBuild({ ...heldRef, indexes: ['_id_'], confirmName: 'items' })
    ).rejects.toMatchObject({ code: INDEX_ERROR_CODES.idIndex })
  })
})
