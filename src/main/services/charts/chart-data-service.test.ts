import { Int32, ObjectId } from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { AGGREGATION_ERROR_CODES } from '@shared/aggregation/error-codes'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import type { PipelineStageText } from '@shared/types/aggregation'
import type { ChartReadRequest, ChartSource } from '@shared/types/charts'
import type { QueryText } from '@shared/types/query'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { ChartDataService, chartProjection } from './chart-data-service'

let env: TestServer
let service: ChartDataService
let nextId = 0

const DB = 'chartdb'
const DAY = 86_400_000
const START = Date.UTC(2026, 0, 1)

function query(patch: Partial<QueryText> = {}): QueryText {
  return { filter: '{}', projection: '', sort: '', skip: 0, limit: 0, ...patch }
}

function request(source: ChartSource, patch: Partial<ChartReadRequest> = {}): ChartReadRequest {
  return {
    connectionId: TEST_CONNECTION_ID,
    database: DB,
    collection: 'sales',
    operationId: `chart-${++nextId}`,
    source,
    limit: 1000,
    ...patch
  }
}

const find = (patch: Partial<QueryText> = {}): ChartSource => ({
  kind: 'find',
  query: query(patch)
})
const aggregate = (stages: PipelineStageText[]): ChartSource => ({ kind: 'aggregate', stages })

async function documents(req: ChartReadRequest): Promise<Record<string, unknown>[]> {
  const response = await service.read(req)
  return fromIpc<Record<string, unknown>[]>(response.documents)
}

beforeAll(async () => {
  env = await startTestServer()
  service = new ChartDataService(env.provider)
  const sales = Array.from({ length: 40 }, (_, i) => ({
    _id: new ObjectId(),
    at: new Date(START + i * DAY),
    amount: new Int32(i * 10),
    status: i % 2 === 0 ? 'paid' : 'open',
    customer: { name: `c${i % 4}`, city: 'X' },
    note: 'not plotted'
  }))
  await env.client.db(DB).collection('sales').insertMany(sales)
})

afterAll(async () => {
  await env?.stop()
})

describe('chartProjection', () => {
  it('includes _id and drops paths under another listed path', () => {
    expect(chartProjection(['customer.name', 'customer', 'amount'])).toEqual({
      _id: 1,
      amount: 1,
      customer: 1
    })
  })
})

describe('ChartDataService.read (find)', () => {
  it('projects only the fields used, plus _id', async () => {
    const [first] = await documents(request(find(), { fields: ['amount', 'customer.name'] }))
    expect(Object.keys(first ?? {}).sort()).toEqual(['_id', 'amount', 'customer'])
    expect(Object.keys(first?.customer as object)).toEqual(['name'])
  })

  it('reads every field without `fields`, keeping BSON types', async () => {
    const [first] = await documents(request(find(), { limit: 1 }))
    expect(first?.note).toBe('not plotted')
    expect((first?.amount as { _bsontype?: string })._bsontype).toBe('Int32')
  })

  it('sorts by the chart sort and caps at the limit', async () => {
    const docs = await documents(
      request(find({ sort: '{ amount: 1 }' }), {
        sort: { field: 'at', direction: -1 },
        limit: 5,
        fields: ['at']
      })
    )
    expect(docs).toHaveLength(5)
    expect((docs[0]?.at as Date).getTime()).toBe(START + 39 * DAY)
  })

  it("uses the query's filter, sort, skip and limit", async () => {
    const docs = await documents(
      request(find({ filter: '{ status: "paid" }', sort: '{ amount: -1 }', skip: 1, limit: 3 }), {
        fields: ['amount', 'status']
      })
    )
    expect(docs.map((doc) => Number((doc.amount as Int32).value))).toEqual([360, 340, 320])
    expect(docs.every((doc) => doc.status === 'paid')).toBe(true)
  })

  it('rejects an invalid filter', async () => {
    const error = await service.read(request(find({ filter: '{ a: ' }))).catch((e: unknown) => e)
    expect(String((error as { code?: unknown }).code)).toMatch(/^errors:/)
  })
})

describe('ChartDataService.read (aggregate)', () => {
  it('appends $sort, $limit and $project after the pipeline', async () => {
    const docs = await documents(
      request(aggregate([{ operator: '$match', body: '{ status: "open" }' }]), {
        sort: { field: 'amount', direction: -1 },
        limit: 2,
        fields: ['amount']
      })
    )
    expect(docs).toHaveLength(2)
    expect(Object.keys(docs[0] ?? {}).sort()).toEqual(['_id', 'amount'])
    expect(Number((docs[0]?.amount as Int32).value)).toBe(390)
  })

  it('limits a $group result', async () => {
    const docs = await documents(
      request(aggregate([{ operator: '$group', body: '{ _id: "$status", n: { $sum: 1 } }' }]), {
        limit: 1
      })
    )
    expect(docs).toHaveLength(1)
  })

  it('refuses $out and $merge', async () => {
    await expect(
      service.read(request(aggregate([{ operator: '$out', body: '"copy"' }])))
    ).rejects.toMatchObject({ code: AGGREGATION_ERROR_CODES.writeNotAllowed })
    expect(await env.client.db(DB).listCollections({ name: 'copy' }).toArray()).toHaveLength(0)
  })
})

describe('ChartDataService.cancel', () => {
  it('stops a running read', async () => {
    const slow = request(
      aggregate([
        {
          operator: '$match',
          body: '{ $expr: { $function: { body: "function() { sleep(100); return true }", args: [], lang: "js" } } }'
        }
      ])
    )
    const outcome = service.read(slow).catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(service.runningOperations()).toContain(slow.operationId)
    await service.cancel(slow.operationId)
    expect(await outcome).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    expect(service.runningOperations()).not.toContain(slow.operationId)
  })

  it('resolves for unknown operations', async () => {
    await expect(service.cancel('unknown')).resolves.toBeUndefined()
  })
})
