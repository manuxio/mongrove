import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BSON,
  Decimal128,
  Double,
  Int32,
  Long,
  ObjectId,
  type Collection,
  type Document
} from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { BULK_ERROR_CODES, BULK_PREVIEW_ISSUES } from '@shared/types/bulk'
import { DOCUMENT_ERROR_CODES } from '@shared/types/documents'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PathGrants } from '../import-export/path-grants'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { grantedPathBackupTarget } from './backup-target'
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

describe('BulkService.count', () => {
  it('counts the matching documents and flags an empty filter', async () => {
    expect(
      await service.count({ ...ref(), operationId: op(), filter: '{ kind: "x" }' })
    ).toMatchObject({ count: 2, emptyFilter: false })
    expect(await service.count({ ...ref(), operationId: op(), filter: '' })).toMatchObject({
      count: 3,
      emptyFilter: true
    })
  })

  it('rejects an invalid filter', async () => {
    await expect(
      service.count({ ...ref(), operationId: op(), filter: '{ a: ' })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.syntax })
  })

  it('is cancelled by cancel', async () => {
    const id = op()
    const slow = service.count({
      ...ref(),
      operationId: id,
      filter:
        '{ $expr: { $function: { body: "function () { sleep(100); return true }", args: [], lang: "js" } } }'
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    const outcome = expect(slow).rejects.toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    await service.cancel(id)
    await outcome
    expect(service.runningOperations()).not.toContain(id)
  })
})

describe('BulkService.preview samples', () => {
  it('samples the first documents in _id order by default', async () => {
    await collection.insertOne({ _id: 0, kind: 'x' } as Document)
    const result = await previewUpdate('{}', '{ $set: { a: 1 } }', 2)
    expect(result.samples.map((s) => s.before['_id'] as unknown)).toEqual([
      new Int32(0),
      new Int32(1)
    ])
  })

  it('samples random matching documents', async () => {
    await collection.insertMany(
      Array.from({ length: 30 }, (_, i): Document => ({
        _id: 100 + i,
        group: i % 2 === 0 ? 'r' : 's'
      }))
    )
    const response = await service.preview({
      ...ref(),
      operationId: op(),
      kind: 'delete',
      filter: '{ group: "r" }',
      sampleSize: 5,
      sampleOrder: 'random'
    })
    const samples = fromIpc<Sample[]>(response.samples)
    expect(response.matchedCount).toBe(15)
    expect(samples).toHaveLength(5)
    expect(samples.every((s) => s.before['group'] === 'r')).toBe(true)
    expect(response.sampleErrors).toEqual([])
  })

  it('reports the samples the server cannot compute and previews the others', async () => {
    await collection.insertMany([
      { _id: 's1', s: '1', group: 'conv' },
      { _id: 's2', s: 'abc', group: 'conv' },
      { _id: 's3', s: '3', group: 'conv' }
    ] as Document[])
    const response = await service.preview({
      ...ref(),
      operationId: op(),
      kind: 'update',
      filter: '{ group: "conv" }',
      update: '[{ $set: { n: { $toInt: "$s" } } }]'
    })
    const samples = fromIpc<Sample[]>(response.samples)
    expect(response.sampleErrors).toHaveLength(1)
    expect(response.sampleErrors[0]).toMatchObject({ index: 1, code: QUERY_ERROR_CODES.server })
    expect(response.sampleErrors[0]?.message).not.toBe('')
    expect(samples.map((s) => s.before['_id'] as unknown)).toEqual(['s1', 's2', 's3'])
    expect(samples[1]?.after).toBeNull()
    // String → Int32, visible in the decoded "after".
    expect(samples[0]?.before['s']).toBe('1')
    expect(samples[0]?.after?.['n']).toEqual(new Int32(1))
    expect((samples[0]?.after?.['n'] as { _bsontype?: string })._bsontype).toBe('Int32')
    expect(samples[2]?.after?.['n']).toEqual(new Int32(3))
  })

  it('gives no error when the conversion has onError', async () => {
    await collection.insertMany([
      { _id: 's1', s: '1', group: 'conv' },
      { _id: 's2', s: 'abc', group: 'conv' }
    ] as Document[])
    const response = await service.preview({
      ...ref(),
      operationId: op(),
      kind: 'update',
      filter: '{ group: "conv" }',
      update: '[{ $set: { n: { $convert: { input: "$s", to: "int", onError: null } } } }]'
    })
    const samples = fromIpc<Sample[]>(response.samples)
    expect(response.sampleErrors).toEqual([])
    expect(samples.map((s) => s.after?.['n'] as unknown)).toEqual([new Int32(1), null])
  })
})

/** ObjectId, int and string `_id`s (type-bracketed in comparisons), 11 documents. */
function mixedDocuments(): Document[] {
  return [
    ...[1, 2, 3, 4].map((i) => ({ _id: i, g: 1, v: new Int32(i) })),
    ...['a', 'b', 'c', 'd'].map((k, i) => ({ _id: k, g: i === 3 ? 2 : 1, v: new Int32(i) })),
    ...[0, 1, 2].map((i) => ({ _id: new ObjectId(), g: 1, v: new Int32(i) }))
  ]
}

describe('BulkService batched changes', () => {
  it('updates batch by batch like a single run, visiting every _id type', async () => {
    const documents = mixedDocuments()
    await collection.deleteMany({})
    await collection.insertMany(documents.map((d) => ({ ...d })))
    const twinName = `${collectionName}-twin`
    const twin = env.client.db(DB).collection(twinName)
    await twin.insertMany(documents.map((d) => ({ ...d })))

    const update = '{ $inc: { v: 10 } }'
    const single = await service.update({
      ...ref(),
      collection: twinName,
      operationId: op(),
      filter: '{ g: 1 }',
      update
    })
    const batched = await service.update({
      ...ref(),
      operationId: op(),
      filter: '{ g: 1 }',
      update,
      batchSize: 2
    })
    expect(single.batch).toBeUndefined()
    expect(batched).toMatchObject({ matchedCount: 10, modifiedCount: 10 })
    expect(batched.matchedCount).toBe(single.matchedCount)
    expect(batched.modifiedCount).toBe(single.modifiedCount)
    expect(batched.batch).toEqual({
      batches: 5,
      failedBatches: 0,
      failedDocuments: 0,
      errors: [],
      stopped: false
    })
    const sorted = { sort: { _id: 1 } } as const
    expect(await collection.find({}, sorted).toArray()).toEqual(
      await twin.find({}, sorted).toArray()
    )
    expect(service.progress('anything')).toBeNull()
  })

  it('deletes batch by batch', async () => {
    await collection.deleteMany({})
    await collection.insertMany(mixedDocuments())
    const result = await service.delete({
      ...ref(),
      operationId: op(),
      filter: '{ g: 1 }',
      batchSize: 3
    })
    expect(result.deletedCount).toBe(10)
    expect(result.batch).toMatchObject({ batches: 4, failedBatches: 0, stopped: false })
    expect(await collection.countDocuments()).toBe(1)
  })

  it('records a failed batch and goes on with the next ones', async () => {
    await collection.deleteMany({})
    await collection.insertMany([
      { _id: 1, v: 1 },
      { _id: 2, v: 1 },
      { _id: 3, v: 1 },
      { _id: 4, v: 'text' },
      { _id: 5, v: 1 },
      { _id: 6, v: 1 }
    ] as Document[])
    const result = await service.update({
      ...ref(),
      operationId: op(),
      filter: '{}',
      update: '{ $inc: { v: 1 } }',
      batchSize: 2
    })
    expect(result.batch).toMatchObject({ batches: 3, failedBatches: 1, failedDocuments: 2 })
    expect(result.batch?.errors).toEqual([
      { code: QUERY_ERROR_CODES.server, message: expect.any(String) as unknown, documents: 2 }
    ])
    expect(result.matchedCount).toBe(4)
    const changed = await collection.find({ v: 2 }).toArray()
    expect(changed.map((d) => d['_id'] as unknown).sort()).toEqual([1, 2, 3, 5, 6])
  })

  it('reports validation failures of a batch with the document code', async () => {
    const name = `${collectionName}-validated`
    await env.client.db(DB).createCollection(name, {
      validator: { $expr: { $lt: ['$v', 10] } }
    })
    const validated = env.client.db(DB).collection(name)
    await validated.insertMany([
      { _id: 1, v: 1 },
      { _id: 2, v: 8 },
      { _id: 3, v: 2 }
    ] as Document[])
    const result = await service.update({
      ...ref(),
      collection: name,
      operationId: op(),
      filter: '{}',
      update: '{ $inc: { v: 5 } }',
      batchSize: 1
    })
    expect(result.batch).toMatchObject({ batches: 3, failedBatches: 1, failedDocuments: 1 })
    expect(result.batch?.errors[0]?.code).toBe(DOCUMENT_ERROR_CODES.validationFailed)
    // The server's errInfo (the failing $expr) travels with the batch error.
    expect(result.batch?.errors[0]?.details?.errInfo).toMatchObject({
      details: { operatorName: '$expr' }
    })
    expect(result.matchedCount).toBe(2)
  })

  it('names the unique index and the duplicated value of a refused update', async () => {
    const name = `${collectionName}-unique`
    const uniqueColl = env.client.db(DB).collection(name)
    await uniqueColl.createIndex({ code: 1 }, { unique: true, name: 'code_unique' })
    await uniqueColl.insertMany([
      { _id: 1, code: 'a' },
      { _id: 2, code: 'b' }
    ] as Document[])
    await expect(
      service.update({
        ...ref(),
        collection: name,
        operationId: op(),
        filter: '{}',
        update: '{ $set: { code: "same" } }'
      })
    ).rejects.toMatchObject({
      code: DOCUMENT_ERROR_CODES.duplicateKey,
      details: { indexName: 'code_unique', keyValue: { code: 'same' } }
    })
  })

  it('stops between batches on cancel and resolves with the partial counts', async () => {
    await collection.insertMany(
      Array.from({ length: 500 }, (_, i): Document => ({ _id: 1000 + i, group: 'big', v: 0 }))
    )
    const id = op()
    const running = service.update({
      ...ref(),
      operationId: id,
      filter: '{ group: "big" }',
      update: '{ $inc: { v: 1 } }',
      batchSize: 1
    })
    for (;;) {
      const progress = service.progress(id)
      if (progress && progress.processed > 0) break
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    await service.cancel(id)
    const result = await running
    expect(result.batch?.stopped).toBe(true)
    expect(result.matchedCount).toBeGreaterThan(0)
    expect(result.matchedCount).toBeLessThan(500)
    expect(result.batch?.batches).toBe(result.matchedCount)
    // The write in flight when Stop was pressed may have been applied.
    const changed = await collection.countDocuments({ group: 'big', v: 1 })
    expect(changed).toBeGreaterThanOrEqual(result.matchedCount)
    expect(changed).toBeLessThanOrEqual(result.matchedCount + 1)
    expect(service.progress(id)).toBeNull()
  })

  it('stops before the next batch when write access is revoked', async () => {
    await collection.deleteMany({})
    await collection.insertMany(mixedDocuments())
    let checks = 0
    // Write access is lost after the second batch.
    const guarded = new BulkService(env.provider, { canWrite: () => ++checks <= 2 })
    const result = await guarded.delete({
      ...ref(),
      operationId: op(),
      filter: '{ g: 1 }',
      batchSize: 3
    })
    expect(result.deletedCount).toBe(6)
    expect(result.batch).toMatchObject({ batches: 2, stopped: true })
    expect(await collection.countDocuments({ g: 1 })).toBe(4)
  })

  it('caps the preview maxTimeMS with the server ceiling', async () => {
    const capped = new BulkService(env.provider, { maxTimeMSCeiling: 50 })
    await collection.insertMany(
      Array.from({ length: 5 }, (_, i): Document => ({ _id: 5000 + i, slow: true }))
    )
    await expect(
      capped.count({
        ...ref(),
        operationId: op(),
        // countDocuments is an aggregation: $where is refused there, $function is not.
        filter:
          '{ slow: true, $expr: { $function: { body: "function() { sleep(100); return true }", args: [], lang: "js" } } }',
        maxTimeMS: 0
      })
    ).rejects.toMatchObject({ code: 'errors:query.timeout' })
  })

  it('rejects a batch size out of range', async () => {
    await expect(
      service.delete({ ...ref(), operationId: op(), filter: '{}', batchSize: 0 })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
  })
})

describe('BulkService.backup', () => {
  let dir: string
  let grants: PathGrants
  let backups: BulkService

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mongrove-bulk-backup-'))
    grants = new PathGrants()
    backups = new BulkService(env.provider, { backupTarget: grantedPathBackupTarget(grants) })
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  const granted = (name: string): string => {
    const path = join(dir, name)
    grants.grant(path, 'write')
    return path
  }

  it('writes the matching documents as canonical EJSON, every type kept', async () => {
    const oid = new ObjectId()
    const date = new Date('2024-05-06T07:08:09.010Z')
    await collection.insertOne({
      _id: oid,
      kind: 'types',
      long: Long.fromString('9007199254740993'),
      decimal: Decimal128.fromString('1.10'),
      date,
      int: new Int32(7),
      double: new Double(2)
    })
    const path = granted('types.json')
    const result = await backups.backup({
      ...ref(),
      operationId: op(),
      filter: '{ kind: { $in: ["types", "x"] } }',
      path
    })
    expect(result).toMatchObject({ documents: 3, path })
    expect(result.bytes).toBe((await stat(path)).size)
    const text = await readFile(path, 'utf8')
    expect(text.startsWith('[\n')).toBe(true)
    expect(text.endsWith('\n]\n')).toBe(true)
    const parsed = BSON.EJSON.parse(text, { relaxed: false }) as Document[]
    expect(parsed).toHaveLength(3)
    const typed = parsed.find((d) => d['kind'] === 'types')
    expect(typed?.['_id']).toBeInstanceOf(ObjectId)
    expect((typed?.['_id'] as ObjectId).equals(oid)).toBe(true)
    expect(typed?.['long']).toBeInstanceOf(Long)
    expect(String(typed?.['long'])).toBe('9007199254740993')
    expect(typed?.['decimal']).toBeInstanceOf(Decimal128)
    expect(String(typed?.['decimal'])).toBe('1.10')
    expect(typed?.['date']).toEqual(date)
    expect(typed?.['int']).toBeInstanceOf(Int32)
    expect(typed?.['double']).toBeInstanceOf(Double)
  })

  it('writes an empty array when nothing matches', async () => {
    const path = granted('empty.json')
    const result = await backups.backup({
      ...ref(),
      operationId: op(),
      filter: '{ kind: "none" }',
      path
    })
    expect(result).toMatchObject({ documents: 0, bytes: 4 })
    expect(await readFile(path, 'utf8')).toBe('[\n]\n')
  })

  it('refuses a path not chosen in the dialog, or no destination at all', async () => {
    const path = join(dir, 'not-granted.json')
    await expect(
      backups.backup({ ...ref(), operationId: op(), filter: '{}', path })
    ).rejects.toMatchObject({ code: BULK_ERROR_CODES.backupDestination })
    await expect(
      backups.backup({ ...ref(), operationId: op(), filter: '{}' })
    ).rejects.toMatchObject({ code: BULK_ERROR_CODES.backupDestination })
    await expect(
      service.backup({ ...ref(), operationId: op(), filter: '{}', path: granted('x.json') })
    ).rejects.toMatchObject({ code: BULK_ERROR_CODES.backupDestination })
    expect(existsSync(path)).toBe(false)
  })

  it('reports a file that cannot be written', async () => {
    // A folder cannot be opened as a file.
    const path = granted('')
    await expect(
      backups.backup({ ...ref(), operationId: op(), filter: '{}', path })
    ).rejects.toMatchObject({ code: BULK_ERROR_CODES.backupFailed })
  })

  it('removes the partial file when cancelled', async () => {
    await collection.insertMany(
      Array.from({ length: 300 }, (_, i): Document => ({ _id: 5000 + i, group: 'slow' }))
    )
    const path = granted('cancelled.json')
    const id = op()
    const running = backups.backup({
      ...ref(),
      operationId: id,
      filter: '{ group: "slow", $where: "sleep(2) || true" }',
      path
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    const outcome = expect(running).rejects.toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    await backups.cancel(id)
    await outcome
    expect(existsSync(path)).toBe(false)
  })
})
