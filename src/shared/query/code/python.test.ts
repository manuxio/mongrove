import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindPythonCode } from './python'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindPythonCode(target, { ...empty, ...query }, comments)
}

/** The import lines and the `query = …` statement. */
function filterOf(filter: string): [string, string] {
  const lines = code({ filter }).split('\n')
  const imports = lines.slice(0, lines.indexOf('from pymongo import MongoClient'))
  const start = lines.findIndex((line) => line.startsWith('query = '))
  const end = lines[start]?.endsWith('{') ? lines.indexOf('}', start) : start
  return [imports.join('\n'), lines.slice(start, end + 1).join('\n')]
}

describe('buildFindPythonCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        'from pymongo import MongoClient',
        '',
        '# Replace with your connection string.',
        'client = MongoClient("mongodb://localhost:27017")',
        'collection = client["shop"]["orders"]',
        '',
        'query = {}',
        '',
        'for document in collection.find(query):',
        '    print(document)',
        '',
        'client.close()',
        ''
      ].join('\n')
    )
  })

  it('chains projection, sort, skip and limit', () => {
    expect(
      code({
        filter: '{ status: "A" }',
        projection: '{ total: 1, _id: 0 }',
        sort: '{ at: -1, score: { $meta: "textScore" } }',
        skip: 10,
        limit: 5
      })
    ).toBe(
      [
        'from pymongo import MongoClient',
        '',
        '# Replace with your connection string.',
        'client = MongoClient("mongodb://localhost:27017")',
        'collection = client["shop"]["orders"]',
        '',
        'query = {"status": "A"}',
        'projection = {"total": 1, "_id": 0}',
        'sort = [("at", -1), ("score", {"$meta": "textScore"})]',
        '',
        'for document in collection.find(query, projection).sort(sort).skip(10).limit(5):',
        '    print(document)',
        '',
        'client.close()',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindPythonCode(
      { database: 'my "db"', collection: 'a\\b' },
      empty,
      comments
    )
    expect(program).toContain('collection = client["my \\"db\\""]["a\\\\b"]')
  })

  it('writes a comment instead of a field that does not parse', () => {
    const lines = code({
      filter: '{ a: ',
      projection: '{ b: x }',
      sort: '{ c: 1 }',
      limit: 2
    }).split('\n')
    expect(lines.slice(6, 13)).toEqual([
      '# The filter has a syntax error.',
      'query = {}',
      '# The projection has a syntax error.',
      'sort = [("c", 1)]',
      '',
      'for document in collection.find(query).sort(sort).limit(2):',
      '    print(document)'
    ])
  })

  it('wraps long documents and imports', () => {
    const filter =
      '{ a: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), b: NumberLong(1), c: NumberDecimal("1"), e: MinKey(), f: MaxKey(), g: Timestamp(1, 2), h: /x/, i: Code("y") }'
    const [imports, query] = filterOf(filter)
    expect(imports).toBe(
      [
        'from bson import (',
        '    Code,',
        '    Decimal128,',
        '    Int64,',
        '    MaxKey,',
        '    MinKey,',
        '    ObjectId,',
        '    Regex,',
        '    Timestamp,',
        ')'
      ].join('\n')
    )
    expect(query).toBe(
      [
        'query = {',
        '    "a": ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"),',
        '    "b": Int64(1),',
        '    "c": Decimal128("1"),',
        '    "e": MinKey(),',
        '    "f": MaxKey(),',
        '    "g": Timestamp(1, 2),',
        '    "h": Regex(r"x"),',
        '    "i": Code("y"),',
        '}'
      ].join('\n')
    )
  })
})

describe('Python BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      'from bson import ObjectId',
      'query = {"_id": ObjectId("5f1d7f3e9b1e8a3d4c2b1a09")}'
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      'from datetime import datetime, timezone\n',
      'query = {"at": datetime(2024, 1, 2, 3, 4, 5, 678000, tzinfo=timezone.utc)}'
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      'from datetime import datetime, timezone\n',
      'query = {"at": datetime(2024, 2, 1, tzinfo=timezone.utc)}'
    ],
    [
      'Date outside the datetime range',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      'from bson import DatetimeMS',
      'query = {"at": DatetimeMS(-62154086400000)}'
    ],
    ['Int32', '{ a: 5, b: NumberInt(-7) }', '', 'query = {"a": 5, "b": -7}'],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      '',
      'query = {"a": 1.0, "b": 1.5, "c": 3000000000.0, "d": -0.0, "e": 1e+21}'
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      '',
      'query = {"a": float("nan"), "b": float("inf"), "c": float("-inf")}'
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      'from bson import Int64',
      'query = {"a": Int64(5), "b": Int64(9007199254740993)}'
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      'from bson import Decimal128',
      'query = {"a": Decimal128("1.10")}'
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      'from uuid import UUID\n\nfrom bson import Binary',
      'query = {"u": Binary.from_uuid(UUID("01234567-89ab-cdef-0123-456789abcdef"))}'
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      'from bson import Binary',
      [
        'query = {',
        '    "b": Binary(bytes.fromhex("0102"), 5),',
        '    "c": Binary(bytes.fromhex("ff")),',
        '}'
      ].join('\n')
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'from bson import Timestamp',
      'query = {"ts": Timestamp(1, 2)}'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      'from bson import Regex',
      'query = {"r": Regex(r"a\\d+", "i"), "g": Regex(r"x", "ms"), "s": Regex(r"y")}'
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      'from bson import Regex',
      'query = {"r": Regex("\\"a\\"\\\\n")}'
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      'from bson import MaxKey, MinKey',
      'query = {"a": MinKey(), "b": MaxKey()}'
    ],
    [
      'None and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      '',
      'query = {"a": None, "b": True, "c": False, "d": None}'
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      '',
      'query = {"a.b": {"x-y": [1, "two", {"z": []}], "e": {}}}'
    ],
    [
      'strings needing escapes',
      `{ s: 'it\\'s "q" \\\\ \\n' }`,
      '',
      `query = {"s": "it's \\"q\\" \\\\ \\n"}`
    ],
    [
      'Code',
      '{ c: Code("return 1", { a: 1 }) }',
      'from bson import Code',
      'query = {"c": Code("return 1", {"a": 1})}'
    ]
  ])('%s', (_name, filter, imports, expected) => {
    const [importLines, query] = filterOf(filter)
    expect(importLines).toBe(imports === '' ? '' : imports)
    expect(query).toBe(expected)
  })
})
