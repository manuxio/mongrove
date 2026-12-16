/**
 * The change builder's templates against a real server (features/bulk-changes.md): every
 * template compiles to an expression the server accepts, the preview shows what the update
 * really writes (types included), and a failing conversion is reported per document.
 */
import { Decimal128, Int32, Long, ObjectId, type Collection, type Document } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fromIpc } from '@shared/bson-serialize'
import {
  compileChanges,
  emptyCase,
  emptyCompute,
  newRow,
  type ChangeRow,
  type ComputeSpec
} from '@shared/bulk/builder'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { BulkService } from './bulk-service'

const DB = 'builderdb'
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

let env: TestServer
let service: BulkService
let collection: Collection
let counter = 0

const ref = (): { connectionId: string; database: string; collection: string } => ({
  connectionId: TEST_CONNECTION_ID,
  database: DB,
  collection: collection.collectionName
})

function compute(field: string, spec: Partial<ComputeSpec>): ChangeRow {
  const row = newRow(`r${++counter}`, 'compute', field)
  return { ...row, compute: { ...emptyCompute(), ...spec } }
}

function updateText(rows: ChangeRow[]): string {
  const result = compileChanges(rows)
  if (!result.ok) throw new Error(JSON.stringify(result.issues))
  return result.update.text
}

interface Sample {
  before: Document
  after: Document | null
}

/** Previews then applies the change to the document `_id: 1`; returns both "after"s. */
async function previewAndApply(
  rows: ChangeRow[]
): Promise<{ after: Document | null; actual: Document | null }> {
  const update = updateText(rows)
  const filter = '{ _id: 1 }'
  const preview = await service.preview({
    ...ref(),
    operationId: `p${++counter}`,
    kind: 'update',
    filter,
    update
  })
  expect(preview.sampleErrors).toEqual([])
  const [sample] = fromIpc<Sample[]>(preview.samples)
  await service.update({ ...ref(), operationId: `u${++counter}`, filter, update })
  const actual = await collection.findOne({ _id: 1 } as Document, PRESERVE_TYPES)
  return { after: sample?.after ?? null, actual }
}

beforeAll(async () => {
  env = await startTestServer()
  service = new BulkService(env.provider)
})

afterAll(async () => {
  await env.stop()
})

beforeEach(async () => {
  collection = env.client.db(DB).collection(`c${++counter}`)
  await collection.insertOne({
    _id: 1,
    first: 'Ada',
    last: 'Lovelace',
    price: new Int32(10),
    qty: new Int32(3),
    code: ' ab-cd ',
    csv: 'a;b;c',
    amount: '42',
    total: new Int32(150),
    at: new Date('2026-03-15T10:30:00Z'),
    atText: '15/03/2026',
    tags: ['x', 'y', 'x'],
    oid: '6b22e098bc6122ba495757f6'
  } as Document)
})

describe('builder templates on the server', () => {
  const cases: [string, ChangeRow[], (doc: Document) => void][] = [
    [
      'copy',
      [compute('copy', { template: 'copy', source: 'first' })],
      (d) => expect(d['copy']).toBe('Ada')
    ],
    [
      'concat',
      [
        compute('full', {
          template: 'concat',
          parts: [
            { kind: 'field', field: 'first', text: '' },
            { kind: 'text', field: '', text: ' ' },
            { kind: 'field', field: 'last', text: '' },
            { kind: 'text', field: '', text: ' #' },
            { kind: 'field', field: 'qty', text: '' }
          ]
        })
      ],
      (d) => expect(d['full']).toBe('Ada Lovelace #3')
    ],
    [
      'arithmetic',
      [
        compute('value', {
          template: 'arithmetic',
          arithmetic: {
            left: { kind: 'field', field: 'price', value: { type: 'int32', text: '' } },
            operator: 'multiply',
            right: { kind: 'field', field: 'qty', value: { type: 'int32', text: '' } },
            round: ''
          }
        })
      ],
      (d) => expect(d['value']).toEqual(new Int32(30))
    ],
    [
      'arithmetic with rounding',
      [
        compute('ratio', {
          template: 'arithmetic',
          arithmetic: {
            left: { kind: 'field', field: 'price', value: { type: 'int32', text: '' } },
            operator: 'divide',
            right: { kind: 'value', field: '', value: { type: 'int32', text: '3' } },
            round: '2'
          }
        })
      ],
      (d) => expect(Number(d['ratio'])).toBe(3.33)
    ],
    [
      'convert string → Int32',
      [
        compute('amount', {
          template: 'convert',
          convert: { to: 'int', onError: 'error', onNull: 'error' }
        })
      ],
      (d) => expect(d['amount']).toEqual(new Int32(42))
    ],
    [
      'convert string → Int64 / Decimal128 / ObjectId',
      [
        compute('asLong', {
          template: 'convert',
          source: 'amount',
          convert: { to: 'long', onError: 'null', onNull: 'null' }
        }),
        compute('asDecimal', {
          template: 'convert',
          source: 'amount',
          convert: { to: 'decimal', onError: 'null', onNull: 'null' }
        }),
        compute('oid', {
          template: 'convert',
          convert: { to: 'objectId', onError: 'keep', onNull: 'null' }
        })
      ],
      (d) => {
        expect(d['asLong']).toEqual(Long.fromNumber(42))
        expect(d['asDecimal']).toEqual(Decimal128.fromString('42'))
        expect(d['oid']).toEqual(new ObjectId('6b22e098bc6122ba495757f6'))
      }
    ],
    [
      'convert keeping the value on error',
      [
        compute('first', {
          template: 'convert',
          convert: { to: 'int', onError: 'keep', onNull: 'null' }
        })
      ],
      (d) => expect(d['first']).toBe('Ada')
    ],
    [
      'string functions',
      [
        compute('upper', {
          template: 'string',
          source: 'first',
          string: { ...emptyCompute().string, fn: 'upper' }
        }),
        compute('code', { template: 'string', string: { ...emptyCompute().string, fn: 'trim' } }),
        compute('part', {
          template: 'string',
          source: 'last',
          string: { ...emptyCompute().string, fn: 'substring', start: '0', length: '4' }
        }),
        compute('dashless', {
          template: 'string',
          source: 'code',
          string: { ...emptyCompute().string, fn: 'replaceAll', find: '-', replacement: '' }
        }),
        compute('pieces', {
          template: 'string',
          source: 'csv',
          string: { ...emptyCompute().string, fn: 'split', delimiter: ';' }
        })
      ],
      (d) => {
        expect(d['upper']).toBe('ADA')
        expect(d['code']).toBe('ab-cd')
        expect(d['part']).toBe('Love')
        expect(d['dashless']).toBe(' abcd ')
        expect(d['pieces']).toEqual(['a', 'b', 'c'])
      }
    ],
    [
      'date functions',
      [
        compute('due', {
          template: 'date',
          source: 'at',
          date: { ...emptyCompute().date, fn: 'add', amount: '7', unit: 'day' }
        }),
        compute('before', {
          template: 'date',
          source: 'at',
          date: { ...emptyCompute().date, fn: 'subtract', amount: '1', unit: 'month' }
        }),
        compute('month', {
          template: 'date',
          source: 'at',
          date: { ...emptyCompute().date, fn: 'trunc', unit: 'month' }
        }),
        compute('parsed', {
          template: 'date',
          source: 'atText',
          date: { ...emptyCompute().date, fn: 'parse', format: '%d/%m/%Y' }
        })
      ],
      (d) => {
        expect(d['due']).toEqual(new Date('2026-03-22T10:30:00Z'))
        expect(d['before']).toEqual(new Date('2026-02-15T10:30:00Z'))
        expect(d['month']).toEqual(new Date('2026-03-01T00:00:00Z'))
        expect(d['parsed']).toEqual(new Date('2026-03-15T00:00:00Z'))
      }
    ],
    [
      'conditional',
      [
        compute('level', {
          template: 'conditional',
          conditional: {
            cases: [
              {
                ...emptyCase(),
                field: 'total',
                comparison: 'gte',
                value: { type: 'int32', text: '1000' },
                then: {
                  kind: 'value',
                  value: { type: 'string', text: 'gold' },
                  field: '',
                  expression: ''
                }
              },
              {
                ...emptyCase(),
                field: 'total',
                comparison: 'gte',
                value: { type: 'int32', text: '100' },
                then: {
                  kind: 'value',
                  value: { type: 'string', text: 'silver' },
                  field: '',
                  expression: ''
                }
              }
            ],
            otherwise: {
              kind: 'value',
              value: { type: 'string', text: 'bronze' },
              field: '',
              expression: ''
            }
          }
        }),
        compute('flag', {
          template: 'conditional',
          conditional: {
            cases: [
              {
                ...emptyCase(),
                field: 'nope',
                comparison: 'missing',
                then: {
                  kind: 'field',
                  value: { type: 'string', text: '' },
                  field: 'first',
                  expression: ''
                }
              }
            ],
            otherwise: {
              kind: 'remove',
              value: { type: 'string', text: '' },
              field: '',
              expression: ''
            }
          }
        })
      ],
      (d) => {
        expect(d['level']).toBe('silver')
        expect(d['flag']).toBe('Ada')
      }
    ],
    [
      'array functions',
      [
        compute('appended', {
          template: 'array',
          source: 'tags',
          array: { fn: 'append', value: { type: 'string', text: 'z' } }
        }),
        compute('removed', {
          template: 'array',
          source: 'tags',
          array: { fn: 'remove', value: { type: 'string', text: 'x' } }
        }),
        compute('unique', {
          template: 'array',
          source: 'tags',
          array: { fn: 'unique', value: { type: 'string', text: '' } }
        }),
        compute('size', {
          template: 'array',
          source: 'tags',
          array: { fn: 'size', value: { type: 'string', text: '' } }
        }),
        compute('fresh', {
          template: 'array',
          array: { fn: 'append', value: { type: 'int32', text: '1' } }
        })
      ],
      (d) => {
        expect(d['appended']).toEqual(['x', 'y', 'x', 'z'])
        expect(d['removed']).toEqual(['y'])
        expect([...(d['unique'] as string[])].sort()).toEqual(['x', 'y'])
        expect(d['size']).toEqual(new Int32(3))
        expect(d['fresh']).toEqual([new Int32(1)])
      }
    ],
    [
      'free expression with plain rows',
      [
        compute('score', {
          template: 'expression',
          expression: '{ $add: ["$price", { $multiply: ["$qty", 2] }] }'
        }),
        { ...newRow('plain1', 'inc', 'qty'), value: { type: 'int32', text: '1' } },
        { ...newRow('plain2', 'rename', 'last'), newName: 'surname' },
        newRow('plain3', 'unset', 'csv')
      ],
      (d) => {
        expect(d['score']).toEqual(new Int32(16))
        expect(d['qty']).toEqual(new Int32(4))
        expect(d['surname']).toBe('Lovelace')
        expect('last' in d).toBe(false)
        expect('csv' in d).toBe(false)
      }
    ]
  ]

  it.each(cases)('%s: the preview equals what the server writes', async (_name, rows, check) => {
    const { after, actual } = await previewAndApply(rows)
    expect(after).not.toBeNull()
    check(after as Document)
    check(actual as Document)
  })

  it('reports a failing conversion per document and previews the others', async () => {
    await collection.insertMany([
      { _id: 2, amount: '7' },
      { _id: 3, amount: 'seven' }
    ] as Document[])
    const update = updateText([
      compute('amount', {
        template: 'convert',
        convert: { to: 'int', onError: 'error', onNull: 'error' }
      })
    ])
    const preview = await service.preview({
      ...ref(),
      operationId: `p${++counter}`,
      kind: 'update',
      filter: '{}',
      update
    })
    const samples = fromIpc<Sample[]>(preview.samples)
    expect(samples.map((s): unknown => s.after?.['amount'] ?? null)).toEqual([
      new Int32(42),
      new Int32(7),
      null
    ])
    expect(preview.sampleErrors).toHaveLength(1)
    expect(preview.sampleErrors[0]).toMatchObject({ index: 2, code: QUERY_ERROR_CODES.server })
    expect(preview.sampleErrors[0]?.message).toMatch(/seven|convert|parse/i)
  })
})
