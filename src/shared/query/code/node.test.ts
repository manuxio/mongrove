import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindNodeCode, jsString } from './node'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindNodeCode(target, { ...empty, ...query }, comments)
}

/** The `import` line and the `const filter = …` statement (first line not indented). */
function filterOf(filter: string): [string, string] {
  const lines = code({ filter }).split('\n')
  const start = lines.findIndex((line) => line.startsWith('  const filter'))
  const end = lines[start]?.endsWith('{') ? lines.indexOf('  }', start) : start
  return [
    lines[0] ?? '',
    lines
      .slice(start, end + 1)
      .join('\n')
      .trim()
  ]
}

describe('buildFindNodeCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        "import { MongoClient } from 'mongodb'",
        '',
        '// Replace with your connection string.',
        "const client = new MongoClient('mongodb://localhost:27017')",
        '',
        'try {',
        "  const collection = client.db('shop').collection('orders')",
        '  const filter = {}',
        '  const documents = await collection.find(filter).toArray()',
        '  console.log(documents)',
        '} finally {',
        '  await client.close()',
        '}',
        ''
      ].join('\n')
    )
  })

  it('puts projection, sort, skip and limit in the options', () => {
    expect(
      code({
        filter: '{ status: "A" }',
        projection: '{ total: 1, _id: 0 }',
        sort: '{ at: -1 }',
        skip: 10,
        limit: 5
      })
    ).toBe(
      [
        "import { MongoClient } from 'mongodb'",
        '',
        '// Replace with your connection string.',
        "const client = new MongoClient('mongodb://localhost:27017')",
        '',
        'try {',
        "  const collection = client.db('shop').collection('orders')",
        "  const filter = { status: 'A' }",
        '  const options = {',
        '    projection: { total: 1, _id: 0 },',
        '    sort: { at: -1 },',
        '    skip: 10,',
        '    limit: 5',
        '  }',
        '  const documents = await collection.find(filter, options).toArray()',
        '  console.log(documents)',
        '} finally {',
        '  await client.close()',
        '}',
        ''
      ].join('\n')
    )
  })

  it('keeps short options on one line and omits empty ones', () => {
    const lines = code({ projection: '{}', sort: ' ', limit: 3 }).split('\n')
    expect(lines).toContain('  const options = { limit: 3 }')
    expect(lines).toContain('  const documents = await collection.find(filter, options).toArray()')
  })

  it('escapes database and collection names', () => {
    const program = buildFindNodeCode({ database: "it's", collection: 'a\\b' }, empty, comments)
    expect(program).toContain(`client.db('it\\'s').collection('a\\\\b')`)
  })

  it('never contains anything but the placeholder connection string', () => {
    expect(code({})).toContain("new MongoClient('mongodb://localhost:27017')")
  })

  it('writes a comment instead of a field that does not parse', () => {
    const lines = code({ filter: '{ a: ', projection: '{ b: 1 }', sort: '{ c: x }' }).split('\n')
    expect(lines.slice(6, 11)).toEqual([
      "  const collection = client.db('shop').collection('orders')",
      '  // The filter has a syntax error.',
      '  const filter = {}',
      '  // The sort has a syntax error.',
      '  const options = { projection: { b: 1 } }'
    ])
  })

  it('wraps long documents one key per line', () => {
    const filter = `{ customer: "a long customer name", city: "a long city name", zip: "00100" }`
    expect(code({ filter }).split('\n').slice(7, 12)).toEqual([
      '  const filter = {',
      "    customer: 'a long customer name',",
      "    city: 'a long city name',",
      "    zip: '00100'",
      '  }'
    ])
  })

  it('wraps a long import list', () => {
    const filter =
      '{ a: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), b: NumberLong(1), c: NumberDecimal("1"), d: Double(1), e: MinKey(), f: MaxKey(), g: Timestamp(1, 2) }'
    expect(code({ filter }).split('\n').slice(0, 11)).toEqual([
      'import {',
      '  MongoClient,',
      '  Decimal128,',
      '  Double,',
      '  Long,',
      '  MaxKey,',
      '  MinKey,',
      '  ObjectId,',
      '  Timestamp',
      "} from 'mongodb'",
      ''
    ])
  })
})

describe('Node.js BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      'ObjectId',
      "const filter = { _id: new ObjectId('5f1d7f3e9b1e8a3d4c2b1a09') }"
    ],
    [
      'Date',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      '',
      "const filter = { at: new Date('2024-01-02T03:04:05.678Z') }"
    ],
    ['Int32', '{ a: 5, b: NumberInt(-7) }', '', 'const filter = { a: 5, b: -7 }'],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0) }',
      'Double',
      'const filter = { a: new Double(1), b: 1.5, c: 3000000000, d: new Double(-0) }'
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      '',
      'const filter = { a: NaN, b: Infinity, c: -Infinity }'
    ],
    [
      'Long',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      'Long',
      [
        'const filter = {',
        '    a: Long.fromNumber(5),',
        "    b: Long.fromString('9007199254740993')",
        '  }'
      ].join('\n')
    ],
    [
      'Long minimum',
      '{ c: NumberLong("-9223372036854775808") }',
      'Long',
      "const filter = { c: Long.fromString('-9223372036854775808') }"
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      'Decimal128',
      "const filter = { a: Decimal128.fromString('1.10') }"
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      'UUID',
      "const filter = { u: new UUID('01234567-89ab-cdef-0123-456789abcdef') }"
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "") }',
      'Binary',
      [
        'const filter = {',
        "    b: Binary.createFromBase64('AQI=', 5),",
        "    c: Binary.createFromBase64('', 0)",
        '  }'
      ].join('\n')
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'Timestamp',
      'const filter = { ts: new Timestamp({ t: 1, i: 2 }) }'
    ],
    [
      'Regex',
      '{ r: /a\\d+/gi, s: RegExp("x", "s") }',
      '',
      'const filter = { r: /a\\d+/gi, s: /x/s }'
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      'MaxKey, MinKey',
      'const filter = { a: new MinKey(), b: new MaxKey() }'
    ],
    [
      'null, booleans and undefined',
      '{ a: null, b: true, c: false, d: undefined }',
      '',
      'const filter = { a: null, b: true, c: false, d: undefined }'
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      '',
      "const filter = { 'a.b': { 'x-y': [1, 'two', { z: [] }], e: {} } }"
    ],
    [
      'strings needing escapes',
      `{ s: 'it\\'s "q" \\\\ \\n' }`,
      '',
      `const filter = { s: 'it\\'s "q" \\\\ \\n' }`
    ],
    [
      'Code',
      '{ c: Code("return 1", { a: 1 }) }',
      'Code',
      "const filter = { c: new Code('return 1', { a: 1 }) }"
    ],
    [
      'functions ($where)',
      '{ $where: function () { return true } }',
      '',
      "const filter = { $where: 'function () { return true }' }"
    ]
  ])('%s', (_name, filter, imports, expected) => {
    const [importLine, filterLine] = filterOf(filter)
    const names = imports === '' ? 'MongoClient' : `MongoClient, ${imports}`
    expect(importLine).toBe(`import { ${names} } from 'mongodb'`)
    expect(filterLine).toBe(expected)
  })
})

describe('jsString', () => {
  it('single-quotes and escapes', () => {
    expect(jsString(`a'b"c\\d\n${String.fromCharCode(0x2028)}`)).toBe(`'a\\'b"c\\\\d\\n\\u2028'`)
  })
})
