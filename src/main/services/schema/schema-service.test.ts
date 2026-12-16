import {
  Binary,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp
} from 'mongodb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { bsonTypeName, FieldCollector, SCHEMA_MAX_PATHS, SchemaService } from './schema-service'

let env: TestServer
let service: SchemaService

const ref = (
  collection: string
): { connectionId: string; database: string; collection: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: 'shop',
  collection
})

beforeAll(async () => {
  env = await startTestServer()
  service = new SchemaService(env.provider)
  const shop = env.client.db('shop')
  await shop.collection('orders').insertMany([
    {
      customerId: new ObjectId(),
      total: new Int32(5),
      price: new Double(1.5),
      big: Long.fromNumber(10),
      dec: Decimal128.fromString('1.1'),
      createdAt: new Date(),
      status: 'new',
      paid: true,
      note: null,
      address: { city: 'Rome', geo: { lat: 1.5, lng: 2.5 } },
      items: [{ sku: 'a', qty: new Int32(1) }, { sku: 'b' }],
      tags: ['x', 'y']
    },
    {
      customerId: 'legacy',
      total: new Int32(7),
      status: 'paid',
      items: [],
      bin: new Binary(Buffer.from('ab')),
      ts: new Timestamp({ t: 1, i: 1 }),
      re: /x/i,
      min: new MinKey(),
      max: new MaxKey()
    }
  ])
  await shop.createCollection('bigOrders', {
    viewOn: 'orders',
    pipeline: [{ $match: { status: 'new' } }]
  })
})

afterAll(async () => {
  await env?.stop()
})

describe('SchemaService.sample', () => {
  it('returns paths, types and counts without values', async () => {
    const sample = await service.sample(ref('orders'))
    expect(sample.sampled).toBe(2)
    expect(sample.truncated).toBe(false)
    const byPath = new Map(sample.fields.map((f) => [f.path, f]))
    expect(byPath.get('total')).toEqual({
      path: 'total',
      count: 2,
      types: [{ type: 'int', count: 2 }]
    })
    expect(
      byPath
        .get('customerId')
        ?.types.map((t) => t.type)
        .sort()
    ).toEqual(['objectId', 'string'])
    expect(byPath.get('price')?.types[0]?.type).toBe('double')
    expect(byPath.get('big')?.types[0]?.type).toBe('long')
    expect(byPath.get('dec')?.types[0]?.type).toBe('decimal')
    expect(byPath.get('createdAt')?.types[0]?.type).toBe('date')
    expect(byPath.get('paid')?.types[0]?.type).toBe('bool')
    expect(byPath.get('note')?.types[0]?.type).toBe('null')
    expect(byPath.get('bin')?.types[0]?.type).toBe('binData')
    expect(byPath.get('ts')?.types[0]?.type).toBe('timestamp')
    expect(byPath.get('re')?.types[0]?.type).toBe('regex')
    expect(byPath.get('min')?.types[0]?.type).toBe('minKey')
    expect(byPath.get('max')?.types[0]?.type).toBe('maxKey')
    expect(byPath.get('address')?.types[0]?.type).toBe('object')
    expect(byPath.get('address.geo.lat')?.types[0]?.type).toBe('double')
    // Array elements are walked through without indexes; counted once per document.
    expect(byPath.get('items')).toMatchObject({ count: 2, types: [{ type: 'array', count: 2 }] })
    expect(byPath.get('items.sku')).toMatchObject({
      count: 1,
      types: [{ type: 'string', count: 2 }]
    })
    expect(byPath.get('items.qty')?.count).toBe(1)
    expect(byPath.has('tags.0')).toBe(false)
    // Sorted by path; only paths, types and counts.
    const paths = sample.fields.map((f) => f.path)
    expect(paths).toEqual([...paths].sort())
    expect(JSON.stringify(sample)).not.toContain('Rome')
    expect(JSON.stringify(sample)).not.toContain('legacy')
  })

  it('samples views', async () => {
    const sample = await service.sample(ref('bigOrders'))
    expect(sample.sampled).toBe(1)
    expect(sample.fields.some((f) => f.path === 'address.city')).toBe(true)
  })

  it('limits the sample size', async () => {
    const sample = await service.sample({ ...ref('orders'), sampleSize: 1 })
    expect(sample.sampled).toBe(1)
  })

  it('returns an empty sample for a missing collection', async () => {
    const sample = await service.sample(ref('missing'))
    expect(sample).toEqual({ sampled: 0, fields: [], truncated: false })
  })

  it('propagates the not-connected error', async () => {
    await expect(service.sample({ ...ref('orders'), connectionId: 'other' })).rejects.toMatchObject(
      {
        code: 'errors:connection.notConnected'
      }
    )
  })
})

describe('FieldCollector', () => {
  it('stops at the path limit', () => {
    const collector = new FieldCollector()
    const wide: Record<string, number> = {}
    for (let i = 0; i < SCHEMA_MAX_PATHS + 10; i++) wide[`f${i}`] = i
    collector.add(wide)
    const result = collector.result()
    expect(result.fields).toHaveLength(SCHEMA_MAX_PATHS)
    expect(result.truncated).toBe(true)
  })

  it('names plain JS values', () => {
    expect(bsonTypeName(1)).toBe('int')
    expect(bsonTypeName(1.5)).toBe('double')
    expect(bsonTypeName(undefined)).toBe('undefined')
  })
})
