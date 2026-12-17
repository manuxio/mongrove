import { Decimal128, Double, Int32, Long, ObjectId } from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { AnalyzedField, SchemaAnalysisRequest } from '@shared/types/schema-analysis'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { analysisPipeline, SchemaAnalysisService } from './schema-analysis-service'

let env: TestServer
let service: SchemaAnalysisService
let nextId = 0

const DB = 'schemadb'
const START = Date.UTC(2026, 0, 1)
const DAY = 86_400_000
/** A filter that makes the server sleep for every document (cancel tests). */
const SLOW_FILTER =
  '{ $expr: { $function: { body: "function() { sleep(30); return true }", args: [], lang: "js" } } }'

function request(patch: Partial<SchemaAnalysisRequest> = {}): SchemaAnalysisRequest {
  return {
    connectionId: TEST_CONNECTION_ID,
    database: DB,
    collection: 'orders',
    operationId: `schema-${++nextId}`,
    sampleSize: 1000,
    ...patch
  }
}

function field(fields: AnalyzedField[], path: string): AnalyzedField {
  const found = fields.find((f) => f.path === path)
  if (!found) throw new Error(`no field ${path}`)
  return found
}

beforeAll(async () => {
  env = await startTestServer()
  service = new SchemaAnalysisService(env.provider)
  const orders = Array.from({ length: 100 }, (_, i) => ({
    _id: ObjectId.createFromTime(Math.floor((START + i * DAY) / 1000)),
    amount: i % 10 === 0 ? new Double(i + 0.5) : new Int32(i),
    status: i % 4 === 0 ? 'open' : 'paid',
    at: new Date(START + i * DAY),
    paid: i % 2 === 0,
    ...(i % 5 === 0 ? {} : { note: i % 3 === 0 ? null : `note ${i}` }),
    customer: { name: `c${i % 7}`, tier: i % 2 === 0 ? 1 : 'gold' },
    items: Array.from({ length: (i % 3) + 1 }, (_, j) => ({ sku: `s${j}`, qty: new Long(j) })),
    tags: ['a', i]
  }))
  await env.client.db(DB).collection('orders').insertMany(orders)
  await env.client
    .db(DB)
    .collection('money')
    .insertMany([{ v: Decimal128.fromString('1.10') }, { v: Decimal128.fromString('9.99') }])
})

afterAll(async () => {
  await env?.stop()
})

describe('analysisPipeline', () => {
  it('samples, after the filter when there is one', () => {
    expect(analysisPipeline(undefined, 10)).toEqual([{ $sample: { size: 10 } }])
    expect(analysisPipeline({}, 10)).toEqual([{ $sample: { size: 10 } }])
    expect(analysisPipeline({ a: 1 }, 5)).toEqual([{ $match: { a: 1 } }, { $sample: { size: 5 } }])
  })
})

describe('SchemaAnalysisService.analyze', () => {
  it('summarises presence, types and values per field path', async () => {
    const analysis = await service.analyze(request())
    expect(analysis).toMatchObject({
      database: DB,
      collection: 'orders',
      sampleSize: 1000,
      sampled: 100,
      filter: '',
      truncated: false
    })
    const { fields } = analysis
    expect(fields.map((f) => f.path)).toEqual([
      '_id',
      'amount',
      'at',
      'customer',
      'customer.name',
      'customer.tier',
      'items',
      'items.qty',
      'items.sku',
      'note',
      'paid',
      'status',
      'tags'
    ])

    const note = field(fields, 'note')
    expect(note.count).toBe(80)
    expect(note.types.map((t) => t.type).sort()).toEqual(['null', 'string'])

    const amount = field(fields, 'amount')
    expect(amount.types).toEqual([
      { type: 'int', count: 90 },
      { type: 'double', count: 10 }
    ])
    expect(fromIpc(amount.numbers?.min as never)).toEqual(new Double(0.5))
    expect(fromIpc(amount.numbers?.max as never)).toEqual(new Int32(99))
    expect(amount.numbers?.histogram.bins.reduce((s, b) => s + b.count, 0)).toBe(100)
    expect(amount.numbers?.histogram.approximate).toBe(false)
    expect(amount.distinct).toBe(100)

    const status = field(fields, 'status')
    expect(status.strings?.top).toEqual([
      { value: 'paid', count: 75 },
      { value: 'open', count: 25 }
    ])
    expect(status.distinct).toBe(2)
    expect(status.strings).toMatchObject({ minLength: 4, maxLength: 4, exact: true })

    const at = field(fields, 'at')
    expect(fromIpc(at.dates?.min as never)).toEqual(new Date(START))
    expect(fromIpc(at.dates?.max as never)).toEqual(new Date(START + 99 * DAY))

    const id = field(fields, '_id')
    expect(id.objectIds?.firstTime).toBe(new Date(START).toISOString())
    expect(id.objectIds?.lastTime).toBe(new Date(START + 99 * DAY).toISOString())
    expect(fromIpc<ObjectId>(id.objectIds?.min as never).toHexString()).toBe(
      ObjectId.createFromTime(START / 1000).toHexString()
    )

    expect(field(fields, 'paid').booleans).toEqual({ trueCount: 50, falseCount: 50 })

    const items = field(fields, 'items')
    expect(items.arrays).toMatchObject({ minLength: 1, maxLength: 3 })
    expect(items.arrays?.elementTypes).toEqual([{ type: 'object', count: 199 }])
    const qty = field(fields, 'items.qty')
    expect(qty.count).toBe(100)
    expect(qty.values).toBe(199)
    expect(qty.types).toEqual([{ type: 'long', count: 199 }])
    expect(fromIpc(qty.numbers?.max as never)).toEqual(new Long(2))

    const tier = field(fields, 'customer.tier')
    expect(tier.types).toEqual([
      { type: 'int', count: 50 },
      { type: 'string', count: 50 }
    ])
    expect(field(fields, 'tags').arrays?.elementTypes).toEqual([
      { type: 'int', count: 100 },
      { type: 'string', count: 100 }
    ])
  })

  it('keeps decimal values exact', async () => {
    const analysis = await service.analyze(request({ collection: 'money' }))
    const v = field(analysis.fields, 'v')
    expect(v.types).toEqual([{ type: 'decimal', count: 2 }])
    expect(String(fromIpc(v.numbers?.min as never))).toBe('1.10')
    expect(String(fromIpc(v.numbers?.max as never))).toBe('9.99')
  })

  it('samples only the requested number of documents', async () => {
    const analysis = await service.analyze(request({ sampleSize: 10 }))
    expect(analysis.sampled).toBe(10)
    expect(field(analysis.fields, '_id').count).toBe(10)
  })

  it('applies the filter before sampling', async () => {
    const analysis = await service.analyze(request({ filter: "{ status: 'open' }" }))
    expect(analysis.sampled).toBe(25)
    expect(analysis.filter).toBe("{ status: 'open' }")
    expect(field(analysis.fields, 'status').strings?.top).toEqual([{ value: 'open', count: 25 }])
  })

  it('reports a filter that is not valid shell syntax', async () => {
    await expect(service.analyze(request({ filter: '{ status: ' }))).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.syntax
    })
  })

  it('returns no fields for an empty or missing collection', async () => {
    const analysis = await service.analyze(request({ collection: 'nothing' }))
    expect(analysis).toMatchObject({ sampled: 0, fields: [] })
  })
})

describe('SchemaAnalysisService progress and cancel', () => {
  it('reports progress while running and stops on cancel', async () => {
    const req = request({ filter: SLOW_FILTER })
    const running = service.analyze(req)
    const settled = running.catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(service.progress(req.operationId)).toMatchObject({ sampleSize: 1000 })
    expect(service.runningOperations()).toContain(req.operationId)
    const started = Date.now()
    await service.cancel(req.operationId)
    expect(await settled).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(service.progress(req.operationId)).toBeNull()
  })

  it('ignores cancel of unknown operations and refuses a duplicate id', async () => {
    await expect(service.cancel('never-started')).resolves.toBeUndefined()
    const req = request({ filter: SLOW_FILTER })
    const first = service.analyze(req).catch((error: unknown) => error)
    await expect(service.analyze(req)).rejects.toMatchObject({
      code: IPC_ERROR_CODES.invalidRequest
    })
    await service.cancel(req.operationId)
    expect(await first).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
  })
})
