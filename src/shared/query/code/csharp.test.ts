import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindCSharpCode } from './csharp'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindCSharpCode(target, { ...empty, ...query }, comments)
}

/**
 * The statements between the collection and the cursor (declarations and the filter),
 * without the indentation of the enclosing block.
 */
function filterOf(filter: string): string {
  const lines = code({ filter }).split('\n')
  const start = lines.findIndex((line) => /collection :?=/.test(line))
  const from = lines.indexOf('', start) + 1
  const to = lines.indexOf('', from)
  return lines
    .slice(from, to)
    .map((line) => line.replace(/^/, ''))
    .join('\n')
}

/** The import, include or using lines at the top of the program. */
function headerOf(filter: string): string {
  const lines = code({ filter }).split('\n')
  const end = lines.findIndex((line) =>
    /^(int main|func main|public class|#\[tokio|\/\/ Replace)/.test(line)
  )
  return lines.slice(0, end).join('\n').trimEnd()
}

describe('buildFindCSharpCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        'using System;',
        'using MongoDB.Bson;',
        'using MongoDB.Driver;',
        '',
        '// Replace with your connection string.',
        'var client = new MongoClient("mongodb://localhost:27017");',
        'var collection = client.GetDatabase("shop")',
        '    .GetCollection<BsonDocument>("orders");',
        '',
        'var filter = new BsonDocument();',
        '',
        'var documents = collection.Find(filter).ToList();',
        'foreach (var document in documents)',
        '{',
        '    Console.WriteLine(document);',
        '}',
        ''
      ].join('\n')
    )
  })

  it('passes projection, sort, skip and limit', () => {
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
        'using System;',
        'using MongoDB.Bson;',
        'using MongoDB.Driver;',
        '',
        '// Replace with your connection string.',
        'var client = new MongoClient("mongodb://localhost:27017");',
        'var collection = client.GetDatabase("shop")',
        '    .GetCollection<BsonDocument>("orders");',
        '',
        'var filter = new BsonDocument { { "status", "A" } };',
        'var projection = new BsonDocument { { "total", 1 }, { "_id", 0 } };',
        'var sort = new BsonDocument {',
        '    { "at", -1 },',
        '    { "score", new BsonDocument { { "$meta", "textScore" } } },',
        '};',
        '',
        'var documents = collection.Find(filter)',
        '    .Project(projection)',
        '    .Sort(sort)',
        '    .Skip(10)',
        '    .Limit(5)',
        '    .ToList();',
        'foreach (var document in documents)',
        '{',
        '    Console.WriteLine(document);',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindCSharpCode(
      { database: 'my "db"', collection: 'a\\b' },
      empty,
      comments
    )
    expect(program).toContain('var collection = client.GetDatabase("my \\"db\\"")')
    expect(program).toContain('    .GetCollection<BsonDocument>("a\\\\b");')
  })

  it('writes a comment instead of a field that does not parse', () => {
    expect(code({ filter: '{ a: ', projection: '{ b: x }', sort: '{ c: 1 }', limit: 2 })).toBe(
      [
        'using System;',
        'using MongoDB.Bson;',
        'using MongoDB.Driver;',
        '',
        '// Replace with your connection string.',
        'var client = new MongoClient("mongodb://localhost:27017");',
        'var collection = client.GetDatabase("shop")',
        '    .GetCollection<BsonDocument>("orders");',
        '',
        '// The filter has a syntax error.',
        'var filter = new BsonDocument();',
        '// The projection has a syntax error.',
        'var sort = new BsonDocument { { "c", 1 } };',
        '',
        'var documents = collection.Find(filter).Sort(sort).Limit(2).ToList();',
        'foreach (var document in documents)',
        '{',
        '    Console.WriteLine(document);',
        '}',
        ''
      ].join('\n')
    )
  })

  it('imports only what is used', () => {
    const filter =
      '{ a: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), b: NumberLong(1), c: NumberDecimal("1"), d: ISODate("2024-01-01T00:00:00Z"), e: MinKey(), f: MaxKey(), g: Timestamp(1, 2), h: /x/, i: Code("y", { s: 1 }), j: UUID("0123456789abcdef0123456789abcdef"), k: BinData(0, "AQI="), l: NaN, m: [1], n: Symbol("z"), o: DBRef("u", 1) }'
    expect(headerOf(filter)).toBe(
      ['using System;', 'using MongoDB.Bson;', 'using MongoDB.Driver;'].join('\n')
    )
    expect(headerOf('{ a: 1 }')).toBe(
      ['using System;', 'using MongoDB.Bson;', 'using MongoDB.Driver;'].join('\n')
    )
  })
})

describe('C# BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      [
        'var filter = new BsonDocument {',
        '    { "_id", ObjectId.Parse("5f1d7f3e9b1e8a3d4c2b1a09") },',
        '};'
      ].join('\n')
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      [
        'var filter = new BsonDocument {',
        '    { "at", new BsonDateTime(new DateTime(2024, 1, 2, 3, 4, 5, 678, DateTimeKind.Utc)) },',
        '};'
      ].join('\n')
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      [
        'var filter = new BsonDocument {',
        '    { "at", new BsonDateTime(new DateTime(2024, 2, 1, 0, 0, 0, DateTimeKind.Utc)) },',
        '};'
      ].join('\n')
    ],
    [
      'Date outside years 1-9999',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      [
        'var filter = new BsonDocument {',
        '    { "at", new BsonDateTime(-62154086400000) /* 0000-06-01T00:00:00.000Z */ },',
        '};'
      ].join('\n')
    ],
    [
      'Int32',
      '{ a: 5, b: NumberInt(-7) }',
      'var filter = new BsonDocument { { "a", 5 }, { "b", -7 } };'
    ],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      [
        'var filter = new BsonDocument {',
        '    { "a", 1.0 },',
        '    { "b", 1.5 },',
        '    { "c", 3000000000.0 },',
        '    { "d", -0.0 },',
        '    { "e", 1e+21 },',
        '};'
      ].join('\n')
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      [
        'var filter = new BsonDocument {',
        '    { "a", double.NaN },',
        '    { "b", double.PositiveInfinity },',
        '    { "c", double.NegativeInfinity },',
        '};'
      ].join('\n')
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      [
        'var filter = new BsonDocument {',
        '    { "a", new BsonInt64(5) },',
        '    { "b", new BsonInt64(9007199254740993) },',
        '};'
      ].join('\n')
    ],
    [
      'Int64 minimum',
      '{ a: NumberLong("-9223372036854775808") }',
      'var filter = new BsonDocument { { "a", new BsonInt64(-9223372036854775808) } };'
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      [
        'var filter = new BsonDocument {',
        '    { "a", new BsonDecimal128(Decimal128.Parse("1.10")) },',
        '};'
      ].join('\n')
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      [
        'var filter = new BsonDocument {',
        '    { "u", new BsonBinaryData(Guid.Parse("01234567-89ab-cdef-0123-456789abcdef"), GuidRepresentation.Standard) },',
        '};'
      ].join('\n')
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      [
        'var filter = new BsonDocument {',
        '    { "b", new BsonBinaryData(Convert.FromHexString("0102"), BsonBinarySubType.MD5) },',
        '    { "c", new BsonBinaryData(Convert.FromHexString("ff"), BsonBinarySubType.Binary) },',
        '};'
      ].join('\n')
    ],
    [
      'empty Binary',
      '{ b: BinData(0, "") }',
      [
        'var filter = new BsonDocument {',
        '    { "b", new BsonBinaryData(Array.Empty<byte>(), BsonBinarySubType.Binary) },',
        '};'
      ].join('\n')
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'var filter = new BsonDocument { { "ts", new BsonTimestamp(1, 2) } };'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      [
        'var filter = new BsonDocument {',
        '    { "r", new BsonRegularExpression(@"a\\d+", "i") },',
        '    { "g", new BsonRegularExpression("x", "ms") },',
        '    { "s", new BsonRegularExpression("y") },',
        '};'
      ].join('\n')
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      'var filter = new BsonDocument { { "r", new BsonRegularExpression(@"""a""\\n") } };'
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      [
        'var filter = new BsonDocument {',
        '    { "a", BsonMinKey.Value },',
        '    { "b", BsonMaxKey.Value },',
        '};'
      ].join('\n')
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      [
        'var filter = new BsonDocument {',
        '    { "a", BsonNull.Value },',
        '    { "b", true },',
        '    { "c", false },',
        '    { "d", BsonNull.Value },',
        '};'
      ].join('\n')
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      [
        'var filter = new BsonDocument {',
        '    { "a.b", new BsonDocument {',
        '        { "x-y", new BsonArray {',
        '            1,',
        '            "two",',
        '            new BsonDocument { { "z", new BsonArray() } },',
        '        } },',
        '        { "e", new BsonDocument() },',
        '    } },',
        '};'
      ].join('\n')
    ],
    [
      'strings needing escapes',
      "{ s: 'it\\'s \"q\" \\\\ \\n\\t\\u0001??=' }",
      'var filter = new BsonDocument { { "s", "it\'s \\"q\\" \\\\ \\n\\t\\u0001??=" } };'
    ],
    [
      'Code',
      '{ c: Code("return 1"), w: Code("f()", { a: 1 }) }',
      [
        'var filter = new BsonDocument {',
        '    { "c", new BsonJavaScript("return 1") },',
        '    { "w", new BsonJavaScriptWithScope("f()", new BsonDocument { { "a", 1 } }) },',
        '};'
      ].join('\n')
    ],
    [
      'Symbol',
      '{ s: Symbol("x") }',
      'var filter = new BsonDocument { { "s", BsonSymbolTable.Lookup("x") } };'
    ],
    [
      'DBRef',
      '{ r: DBRef("users", 5, "app") }',
      [
        'var filter = new BsonDocument {',
        '    { "r", new BsonDocument {',
        '        { "$ref", "users" },',
        '        { "$id", 5 },',
        '        { "$db", "app" },',
        '    } },',
        '};'
      ].join('\n')
    ]
  ])('%s', (_name, filter, expected) => {
    expect(filterOf(filter)).toBe(expected)
  })
})
