import { Int32, Long, type Collection, type Document } from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { BULK_ERROR_CODES, BULK_PREVIEW_ISSUES } from '@shared/types/bulk'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { BulkService } from './bulk-service'

const DB = 'bulkdb'
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

let env: TestServer
let service: BulkService
let collection: Collection
let collectionName: string
let counter = 0
let operation = 0

const ref = (): { connectionId: string; database: string; collection: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: DB,
  collection: collectionName
})
const op = (): string => `op-${++operation}`

interface Sample {
  before: Document
  after: Document | null
}

async function previewUpdate(
  filter: string,
  update: string,
  sampleSize?: number
): Promise<{ samples: Sample[]; issue?: unknown; matchedCount: number; emptyFilter: boolean }> {
  const response = await service.preview({
    ...ref(),
    operationId: op(),
    kind: 'update',
    filter,
    update,
    ...(sampleSize ? { sampleSize } : {})
  })
  return { ...response, samples: fromIpc<Sample[]>(response.samples) }
}

/** The "after" of one document, previewed, then the document as really updated. */
async function previewAndApply(
  document: Document,
  update: string
): Promise<{ after: Document | null; actual: Document | null }> {
  await collection.insertOne(document)
  const filter = `{ _id: ${JSON.stringify(document['_id'])} }`
  const { samples } = await previewUpdate(filter, update)
  await service.update({ ...ref(), operationId: op(), filter, update })
  const byId: Document = { _id: document['_id'] as unknown }
  const actual = await collection.findOne(byId, PRESERVE_TYPES)
  return { after: samples[0]?.after ?? null, actual }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new BulkService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(async () => {
  collectionName = `c${++counter}`
  collection = env.client.db(DB).collection(collectionName)
  env.provider.config = {
    ...env.provider.config,
    appearance: { ...env.provider.config.appearance, typedConfirmation: false }
  }
  await collection.insertMany([
    { _id: 1, n: new Int32(1), tags: ['a'], kind: 'x' },
    { _id: 2, n: new Int32(2), tags: [], kind: 'x' },
    { _id: 3, n: new Int32(3), kind: 'y' }
  ] as Document[])
})

describe('BulkService.preview', () => {
  it('counts the matching documents and previews an update without writing', async () => {
    const result = await previewUpdate('{ kind: "x" }', '{ $inc: { n: 10 }, $set: { done: true } }')
    expect(result.matchedCount).toBe(2)
    expect(result.emptyFilter).toBe(false)
    expect(result.issue).toBeUndefined()
    expect(result.samples.map((s) => s.before['n'] as unknown)).toEqual([
      new Int32(1),
      new Int32(2)
    ])
    expect(result.samples.map((s) => s.after?.['n'] as unknown)).toEqual([
      new Int32(11),
      new Int32(12)
    ])
    expect(result.samples.every((s) => s.after?.['done'] === true)).toBe(true)
    // Nothing was written.
    expect(await collection.countDocuments({ done: true })).toBe(0)
  })

  it('flags an empty filter and limits the samples', async () => {
    const result = await previewUpdate('', '{ $set: { a: 1 } }', 2)
    expect(result.emptyFilter).toBe(true)
    expect(result.matchedCount).toBe(3)
    expect(result.samples).toHaveLength(2)
  })

  it('previews a pipeline update', async () => {
    const result = await previewUpdate(
      '{ _id: 3 }',
      '[{ $set: { copy: "$kind" } }, { $unset: "n" }]'
    )
    expect(result.samples[0]?.after).toEqual({ _id: new Int32(3), kind: 'y', copy: 'y' })
  })

  it('previews a delete with the documents only', async () => {
    const response = await service.preview({
      ...ref(),
      operationId: op(),
      kind: 'delete',
      filter: '{ n: { $gte: 2 } }'
    })
    const samples = fromIpc<Sample[]>(response.samples)
    expect(response.matchedCount).toBe(2)
    expect(samples.map((s) => s.after)).toEqual([null, null])
  })

  it('reports updates it cannot preview, and still counts', async () => {
    const positional = await previewUpdate('{}', '{ $set: { "tags.$": "b" } }')
    expect(positional.issue).toEqual({
      code: BULK_PREVIEW_ISSUES.positionalPath,
      detail: 'tags.$'
    })
    expect(positional.matchedCount).toBe(3)
    expect(positional.samples.every((s) => s.after === null)).toBe(true)
    const bit = await previewUpdate('{}', '{ $bit: { n: { and: 1 } } }')
    expect(bit.issue).toEqual({ code: BULK_PREVIEW_ISSUES.unsupportedOperator, detail: '$bit' })
    const numeric = await previewUpdate('{}', '{ $set: { "tags.0": "b" } }')
    expect(numeric.issue).toMatchObject({ code: BULK_PREVIEW_ISSUES.numericPath })
  })

  it('rejects invalid filters and updates with their codes', async () => {
    await expect(
      service.preview({ ...ref(), operationId: op(), kind: 'delete', filter: '{ a: ' })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.syntax })
    for (const [update, code] of [
      ['', BULK_ERROR_CODES.updateRequired],
      ['{ a: 1 }', BULK_ERROR_CODES.updateNeedsOperators],
      ['[{ $out: "other" }]', BULK_ERROR_CODES.pipelineStage],
      ['[{ $merge: { into: "other" } }]', BULK_ERROR_CODES.pipelineStage],
      ['5', BULK_ERROR_CODES.updateNotDocumentOrPipeline]
    ] as const) {
      await expect(previewUpdate('{}', update)).rejects.toMatchObject({ code })
    }
    expect(await env.client.db(DB).listCollections({ name: 'other' }).toArray()).toEqual([])
  })
})

describe('preview matches the real update', () => {
  const cases: [string, Document, string][] = [
    ['$set nested', { _id: 'a', a: { b: 1 } }, '{ $set: { "a.c": NumberLong(5), d: [1, 2] } }'],
    ['$unset', { _id: 'b', a: 1, b: { c: 1, d: 2 } }, '{ $unset: { a: "", "b.c": 1 } }'],
    ['$inc missing and Int64', { _id: 'c', l: new Long(5) }, '{ $inc: { l: 1, m: 2.5 } }'],
    ['$mul', { _id: 'd', x: new Int32(3) }, '{ $mul: { x: 2, y: 4 } }'],
    ['$min / $max', { _id: 'e', lo: 5, hi: 5 }, '{ $min: { lo: 3, new: 1 }, $max: { hi: 3 } }'],
    ['$rename', { _id: 'f', a: 1, b: 2 }, '{ $rename: { a: "z", missing: "w" } }'],
    ['$push', { _id: 'g', t: [1, 2] }, '{ $push: { t: 3, u: "x" } }'],
    [
      '$push $each $position $slice',
      { _id: 'h', t: [1, 2, 3] },
      '{ $push: { t: { $each: [8, 9], $position: 1, $slice: 4 } } }'
    ],
    [
      '$push $slice negative',
      { _id: 'i', t: [1, 2, 3] },
      '{ $push: { t: { $each: [4], $slice: -2 } } }'
    ],
    ['$addToSet', { _id: 'j', t: [1, 2] }, '{ $addToSet: { t: { $each: [2, 3, 3] }, u: 1 } }'],
    ['$pop last', { _id: 'k', t: [1, 2, 3], one: [1] }, '{ $pop: { t: 1, one: 1 } }'],
    ['$pop first', { _id: 'l', t: [1, 2, 3] }, '{ $pop: { t: -1 } }'],
    ['$pull', { _id: 'm', t: [1, 2, 1, 3] }, '{ $pull: { t: 1 } }'],
    ['$pullAll', { _id: 'n', t: [1, 2, 3, 2] }, '{ $pullAll: { t: [2, 3] } }'],
    ['$setOnInsert ignored', { _id: 'o', a: 1 }, '{ $set: { a: 2 }, $setOnInsert: { b: 1 } }'],
    ['pipeline', { _id: 'p', a: 2 }, '[{ $set: { b: { $multiply: ["$a", 10] } } }]']
  ]
  for (const [name, document, update] of cases) {
    it(name, async () => {
      const { after, actual } = await previewAndApply(document, update)
      expect(after).toEqual(actual)
    })
  }

  it('$currentDate gives a date', async () => {
    const { after, actual } = await previewAndApply({ _id: 'q' }, '{ $currentDate: { at: true } }')
    expect(after?.['at']).toBeInstanceOf(Date)
    expect(actual?.['at']).toBeInstanceOf(Date)
  })
})

describe('BulkService.update / delete', () => {
  it('updates every matching document and reports the counts', async () => {
    const result = await service.update({
      ...ref(),
      operationId: op(),
      filter: '{ kind: "x" }',
      update: '{ $set: { n: 1 } }'
    })
    expect(result).toMatchObject({ matchedCount: 2, modifiedCount: 1 })
    expect(await collection.countDocuments({ n: 1 })).toBe(2)
  })

  it('deletes every matching document', async () => {
    const result = await service.delete({ ...ref(), operationId: op(), filter: '{ kind: "x" }' })
    expect(result.deletedCount).toBe(2)
    expect(await collection.countDocuments()).toBe(1)
  })

  it('requires the typed collection name when the connection asks for it', async () => {
    env.provider.config = {
      ...env.provider.config,
      appearance: { ...env.provider.config.appearance, typedConfirmation: true }
    }
    for (const confirmName of [undefined, 'wrong']) {
      await expect(
        service.delete({
          ...ref(),
          operationId: op(),
          filter: '{}',
          ...(confirmName ? { confirmName } : {})
        })
      ).rejects.toMatchObject({ code: BULK_ERROR_CODES.confirmationRequired })
      await expect(
        service.update({
          ...ref(),
          operationId: op(),
          filter: '{}',
          update: '{ $set: { a: 1 } }',
          ...(confirmName ? { confirmName } : {})
        })
      ).rejects.toMatchObject({ code: BULK_ERROR_CODES.confirmationRequired })
    }
    expect(await collection.countDocuments()).toBe(3)
    const deleted = await service.delete({
      ...ref(),
      operationId: op(),
      filter: '{}',
      confirmName: collectionName
    })
    expect(deleted.deletedCount).toBe(3)
  })

  it('reports server errors of the update', async () => {
    await expect(
      service.update({ ...ref(), operationId: op(), filter: '{}', update: '{ $inc: { kind: 1 } }' })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.server })
  })

  it('cancels a running operation', async () => {
    const id = op()
    const slow = service.update({
      ...ref(),
      operationId: id,
      filter: '{ $where: "sleep(200) || true" }',
      update: '{ $set: { slow: true } }'
    })
    // Wait until the operation is registered, then cancel it.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(service.runningOperations()).toContain(id)
    const outcome = expect(slow).rejects.toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    await service.cancel(id)
    await outcome
    expect(service.runningOperations()).not.toContain(id)
  })

  it('rejects an operation id already in use', async () => {
    const id = op()
    const slow = service.delete({
      ...ref(),
      operationId: id,
      filter: '{ $where: "sleep(100) || false" }'
    })
    await expect(service.delete({ ...ref(), operationId: id, filter: '{}' })).rejects.toMatchObject(
      {
        code: 'errors:ipc.invalidRequest'
      }
    )
    await slow
  })
})
