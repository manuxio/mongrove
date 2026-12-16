import { Decimal128, Int32, ObjectId, type Document } from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { AGGREGATION_ERROR_CODES } from '@shared/aggregation/error-codes'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { AggregationRequestBase, PipelineStageText } from '@shared/types/aggregation'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  startTestServer,
  TEST_CONNECTION_ID,
  testConnectionConfig,
  type TestServer
} from '../query/test-support'
import { AggregationService } from './aggregation-service'

let env: TestServer
let service: AggregationService
let nextId = 0

const DB = 'aggdb'

function base(stages: PipelineStageText[], collection = 'orders'): AggregationRequestBase {
  return {
    connectionId: TEST_CONNECTION_ID,
    database: DB,
    collection,
    operationId: `agg-${++nextId}`,
    stages
  }
}

const match = (body: string): PipelineStageText => ({ operator: '$match', body })
/** A $match that sleeps `ms` per document on the server. */
const slowStage = (ms: number): PipelineStageText =>
  match(
    `{ $expr: { $function: { body: "function() { sleep(${ms}); return true }", args: [], lang: "js" } } }`
  )
const sortBy = (body: string): PipelineStageText => ({ operator: '$sort', body })

beforeAll(async () => {
  env = await startTestServer()
  service = new AggregationService(env.provider)
  const orders = Array.from({ length: 30 }, (_, i) => ({
    _id: new ObjectId(),
    i: new Int32(i),
    status: i % 3 === 0 ? 'A' : 'B',
    cost: Decimal128.fromString(`${i}.50`)
  }))
  await env.client.db(DB).collection('orders').insertMany(orders)
})

afterAll(async () => {
  await env?.stop()
})

describe('AggregationService.aggregate', () => {
  it('pages through the result and keeps BSON types', async () => {
    const stages = [match('{ status: "A" }'), sortBy('{ i: 1 }')]
    const first = await service.aggregate({ ...base(stages), page: 0, pageSize: 4 })
    const docs = fromIpc<Array<{ i: Int32; cost: Decimal128 }>>(first.documents)
    expect(docs.map((d) => d.i.value)).toEqual([0, 3, 6, 9])
    expect(docs[0]?.cost._bsontype).toBe('Decimal128')
    expect(first).toMatchObject({ firstIndex: 0, hasMore: true })

    const last = await service.aggregate({ ...base(stages), page: 2, pageSize: 4 })
    expect(fromIpc<Array<{ i: Int32 }>>(last.documents).map((d) => d.i.value)).toEqual([24, 27])
    expect(last).toMatchObject({ firstIndex: 8, hasMore: false })
  })

  it('runs an empty pipeline', async () => {
    const result = await service.aggregate({ ...base([]), page: 0, pageSize: 50 })
    expect(fromIpc<Document[]>(result.documents)).toHaveLength(30)
  })

  it('parses the stages again and reports invalid ones', async () => {
    await expect(
      service.aggregate({ ...base([match('{ a: ')]), page: 0, pageSize: 5 })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.syntax })
    await expect(
      service.aggregate({ ...base([{ operator: '$limit', body: '"x"' }]), page: 0, pageSize: 5 })
    ).rejects.toMatchObject({ code: AGGREGATION_ERROR_CODES.expectedNumber })
  })

  it('refuses $out and $merge', async () => {
    await expect(
      service.aggregate({
        ...base([{ operator: '$out', body: '"copy"' }]),
        page: 0,
        pageSize: 5
      })
    ).rejects.toMatchObject({ code: AGGREGATION_ERROR_CODES.writeNotAllowed })
    const collections = await env.client.db(DB).listCollections({ name: 'copy' }).toArray()
    expect(collections).toHaveLength(0)
  })

  it('reports server errors with their message', async () => {
    await expect(
      service.aggregate({ ...base([{ operator: '$nope', body: '{}' }]), page: 0, pageSize: 5 })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.server })
  })

  it('refuses an operation id already in use', async () => {
    const id = 'dup-agg'
    const slow = service.aggregate({
      ...base([slowStage(300)]),
      operationId: id,
      page: 0,
      pageSize: 1
    })
    await expect(
      service.aggregate({ ...base([]), operationId: id, page: 0, pageSize: 1 })
    ).rejects.toMatchObject({ code: IPC_ERROR_CODES.invalidRequest })
    await slow.catch(() => undefined)
  })
})

describe('AggregationService.preview', () => {
  it('returns the first N documents leaving the stages', async () => {
    const result = await service.preview({
      ...base([match('{ status: "B" }'), sortBy('{ i: -1 }')]),
      limit: 3
    })
    const docs = fromIpc<Array<{ i: Int32 }>>(result.documents)
    expect(docs.map((d) => d.i.value)).toEqual([29, 28, 26])
  })

  it('never runs $out or $merge', async () => {
    await expect(
      service.preview({ ...base([{ operator: '$merge', body: '"copy"' }]), limit: 3 })
    ).rejects.toMatchObject({ code: AGGREGATION_ERROR_CODES.writeNotAllowed })
  })
})

describe('AggregationService.count and explain', () => {
  it('counts the result', async () => {
    const result = await service.count(base([match('{ status: "A" }')]))
    expect(result.count).toBe(10)
    const none = await service.count(base([match('{ status: "Z" }')]))
    expect(none.count).toBe(0)
  })

  it('explains the pipeline with a summary', async () => {
    const result = await service.explain(base([match('{ status: "A" }')]))
    expect(result.summary.stages.length).toBeGreaterThan(0)
    expect(result.raw).toBeTypeOf('object')
  })
})

describe('AggregationService.write', () => {
  it('runs $out and reports the target', async () => {
    const result = await service.write(
      base([match('{ status: "A" }'), { operator: '$out', body: '"onlyA"' }])
    )
    expect(result.target).toBe(`${DB}.onlyA`)
    expect(await env.client.db(DB).collection('onlyA').countDocuments()).toBe(10)
  })

  it('runs $merge into another database', async () => {
    const result = await service.write(
      base([
        match('{ status: "B" }'),
        { operator: '$merge', body: '{ into: { db: "otherdb", coll: "merged" } }' }
      ])
    )
    expect(result.target).toBe('otherdb.merged')
    expect(await env.client.db('otherdb').collection('merged').countDocuments()).toBe(20)
  })

  it('needs a final $out / $merge', async () => {
    await expect(service.write(base([match('{}')]))).rejects.toMatchObject({
      code: AGGREGATION_ERROR_CODES.writeMissing
    })
  })

  it('needs the target name typed on protected connections', async () => {
    env.provider.config = testConnectionConfig({
      appearance: { ...testConnectionConfig().appearance, typedConfirmation: true }
    })
    try {
      const stages = [{ operator: '$out', body: '"protectedOut"' }]
      await expect(service.write(base(stages))).rejects.toMatchObject({
        code: AGGREGATION_ERROR_CODES.confirmationRequired
      })
      await expect(service.write({ ...base(stages), confirmName: 'orders' })).rejects.toMatchObject(
        { code: AGGREGATION_ERROR_CODES.confirmationRequired }
      )
      const result = await service.write({ ...base(stages), confirmName: 'protectedOut' })
      expect(result.target).toBe(`${DB}.protectedOut`)
    } finally {
      env.provider.config = testConnectionConfig()
    }
  })
})

describe('AggregationService.cancel', () => {
  it('stops a running pipeline', async () => {
    const request = {
      ...base([slowStage(100)]),
      page: 0,
      pageSize: 50
    }
    const running = service.aggregate(request)
    const outcome = running.catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(service.runningOperations()).toContain(request.operationId)
    await service.cancel(request.operationId)
    expect(await outcome).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    expect(service.runningOperations()).not.toContain(request.operationId)
  })

  it('times out with maxTimeMS', async () => {
    await expect(
      service.aggregate({
        ...base([slowStage(100)]),
        maxTimeMS: 50,
        page: 0,
        pageSize: 50
      })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.timeout })
  })

  it('resolves for unknown operations', async () => {
    await expect(service.cancel('unknown')).resolves.toBeUndefined()
  })
})
