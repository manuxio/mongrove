import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindGoCode } from './go'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindGoCode(target, { ...empty, ...query }, comments)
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
    .map((line) => line.replace(/^\t/, ''))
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

describe('buildFindGoCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        'package main',
        '',
        'import (',
        '\t"context"',
        '\t"fmt"',
        '\t"log"',
        '',
        '\t"go.mongodb.org/mongo-driver/v2/bson"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo/options"',
        ')',
        '',
        'func main() {',
        '\tctx := context.Background()',
        '',
        '\t// Replace with your connection string.',
        '\tclient, err := mongo.Connect(options.Client().ApplyURI("mongodb://localhost:27017"))',
        '\tif err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '\tdefer client.Disconnect(ctx)',
        '\tcollection := client.Database("shop").Collection("orders")',
        '',
        '\tfilter := bson.D{}',
        '',
        '\tcursor, err := collection.Find(ctx, filter)',
        '\tif err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '\tdefer cursor.Close(ctx)',
        '',
        '\tfor cursor.Next(ctx) {',
        '\t\tvar document bson.M',
        '\t\tif err := cursor.Decode(&document); err != nil {',
        '\t\t\tlog.Fatal(err)',
        '\t\t}',
        '\t\tfmt.Println(document)',
        '\t}',
        '\tif err := cursor.Err(); err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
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
        'package main',
        '',
        'import (',
        '\t"context"',
        '\t"fmt"',
        '\t"log"',
        '',
        '\t"go.mongodb.org/mongo-driver/v2/bson"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo/options"',
        ')',
        '',
        'func main() {',
        '\tctx := context.Background()',
        '',
        '\t// Replace with your connection string.',
        '\tclient, err := mongo.Connect(options.Client().ApplyURI("mongodb://localhost:27017"))',
        '\tif err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '\tdefer client.Disconnect(ctx)',
        '\tcollection := client.Database("shop").Collection("orders")',
        '',
        '\tfilter := bson.D{{Key: "status", Value: "A"}}',
        '\tprojection := bson.D{{Key: "total", Value: 1}, {Key: "_id", Value: 0}}',
        '\tsort := bson.D{',
        '\t\t{Key: "at", Value: -1},',
        '\t\t{Key: "score", Value: bson.D{{Key: "$meta", Value: "textScore"}}},',
        '\t}',
        '\topts := options.Find().',
        '\t\tSetProjection(projection).',
        '\t\tSetSort(sort).',
        '\t\tSetSkip(10).',
        '\t\tSetLimit(5)',
        '',
        '\tcursor, err := collection.Find(ctx, filter, opts)',
        '\tif err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '\tdefer cursor.Close(ctx)',
        '',
        '\tfor cursor.Next(ctx) {',
        '\t\tvar document bson.M',
        '\t\tif err := cursor.Decode(&document); err != nil {',
        '\t\t\tlog.Fatal(err)',
        '\t\t}',
        '\t\tfmt.Println(document)',
        '\t}',
        '\tif err := cursor.Err(); err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindGoCode({ database: 'my "db"', collection: 'a\\b' }, empty, comments)
    expect(program).toContain('\tcollection := client.Database("my \\"db\\"").Collection("a\\\\b")')
  })

  it('writes a comment instead of a field that does not parse', () => {
    expect(code({ filter: '{ a: ', projection: '{ b: x }', sort: '{ c: 1 }', limit: 2 })).toBe(
      [
        'package main',
        '',
        'import (',
        '\t"context"',
        '\t"fmt"',
        '\t"log"',
        '',
        '\t"go.mongodb.org/mongo-driver/v2/bson"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo/options"',
        ')',
        '',
        'func main() {',
        '\tctx := context.Background()',
        '',
        '\t// Replace with your connection string.',
        '\tclient, err := mongo.Connect(options.Client().ApplyURI("mongodb://localhost:27017"))',
        '\tif err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '\tdefer client.Disconnect(ctx)',
        '\tcollection := client.Database("shop").Collection("orders")',
        '',
        '\t// The filter has a syntax error.',
        '\tfilter := bson.D{}',
        '\t// The projection has a syntax error.',
        '\tsort := bson.D{{Key: "c", Value: 1}}',
        '\topts := options.Find().SetSort(sort).SetLimit(2)',
        '',
        '\tcursor, err := collection.Find(ctx, filter, opts)',
        '\tif err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '\tdefer cursor.Close(ctx)',
        '',
        '\tfor cursor.Next(ctx) {',
        '\t\tvar document bson.M',
        '\t\tif err := cursor.Decode(&document); err != nil {',
        '\t\t\tlog.Fatal(err)',
        '\t\t}',
        '\t\tfmt.Println(document)',
        '\t}',
        '\tif err := cursor.Err(); err != nil {',
        '\t\tlog.Fatal(err)',
        '\t}',
        '}',
        ''
      ].join('\n')
    )
  })

  it('imports only what is used', () => {
    const filter =
      '{ a: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), b: NumberLong(1), c: NumberDecimal("1"), d: ISODate("2024-01-01T00:00:00Z"), e: MinKey(), f: MaxKey(), g: Timestamp(1, 2), h: /x/, i: Code("y", { s: 1 }), j: UUID("0123456789abcdef0123456789abcdef"), k: BinData(0, "AQI="), l: NaN, m: [1], n: Symbol("z"), o: DBRef("u", 1) }'
    expect(headerOf(filter)).toBe(
      [
        'package main',
        '',
        'import (',
        '\t"context"',
        '\t"encoding/hex"',
        '\t"fmt"',
        '\t"log"',
        '\t"math"',
        '\t"time"',
        '',
        '\t"go.mongodb.org/mongo-driver/v2/bson"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo/options"',
        ')'
      ].join('\n')
    )
    expect(headerOf('{ a: 1 }')).toBe(
      [
        'package main',
        '',
        'import (',
        '\t"context"',
        '\t"fmt"',
        '\t"log"',
        '',
        '\t"go.mongodb.org/mongo-driver/v2/bson"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo"',
        '\t"go.mongodb.org/mongo-driver/v2/mongo/options"',
        ')'
      ].join('\n')
    )
  })
})

describe('Go BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      [
        'filter := bson.D{',
        '\t{Key: "_id", Value: must(bson.ObjectIDFromHex("5f1d7f3e9b1e8a3d4c2b1a09"))},',
        '}'
      ].join('\n')
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      [
        'filter := bson.D{',
        '\t{Key: "at", Value: bson.NewDateTimeFromTime(time.Date(2024, time.January, 2, 3, 4, 5, 678000000, time.UTC))},',
        '}'
      ].join('\n')
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      [
        'filter := bson.D{',
        '\t{Key: "at", Value: bson.NewDateTimeFromTime(time.Date(2024, time.February, 1, 0, 0, 0, 0, time.UTC))},',
        '}'
      ].join('\n')
    ],
    [
      'Date outside years 1-9999',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      [
        'filter := bson.D{',
        '\t{Key: "at", Value: bson.NewDateTimeFromTime(time.Date(0, time.June, 1, 0, 0, 0, 0, time.UTC))},',
        '}'
      ].join('\n')
    ],
    [
      'Int32',
      '{ a: 5, b: NumberInt(-7) }',
      'filter := bson.D{{Key: "a", Value: 5}, {Key: "b", Value: -7}}'
    ],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      [
        'filter := bson.D{',
        '\t{Key: "a", Value: 1.0},',
        '\t{Key: "b", Value: 1.5},',
        '\t{Key: "c", Value: 3000000000.0},',
        '\t{Key: "d", Value: math.Copysign(0, -1)},',
        '\t{Key: "e", Value: 1e+21},',
        '}'
      ].join('\n')
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      [
        'filter := bson.D{',
        '\t{Key: "a", Value: math.NaN()},',
        '\t{Key: "b", Value: math.Inf(1)},',
        '\t{Key: "c", Value: math.Inf(-1)},',
        '}'
      ].join('\n')
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      [
        'filter := bson.D{',
        '\t{Key: "a", Value: int64(5)},',
        '\t{Key: "b", Value: int64(9007199254740993)},',
        '}'
      ].join('\n')
    ],
    [
      'Int64 minimum',
      '{ a: NumberLong("-9223372036854775808") }',
      'filter := bson.D{{Key: "a", Value: int64(-9223372036854775808)}}'
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      'filter := bson.D{{Key: "a", Value: must(bson.ParseDecimal128("1.10"))}}'
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      [
        'filter := bson.D{',
        '\t{Key: "u", Value: bson.Binary{Subtype: 4, Data: must(hex.DecodeString("0123456789abcdef0123456789abcdef"))}},',
        '}'
      ].join('\n')
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      [
        'filter := bson.D{',
        '\t{Key: "b", Value: bson.Binary{Subtype: 5, Data: must(hex.DecodeString("0102"))}},',
        '\t{Key: "c", Value: bson.Binary{Subtype: 0, Data: must(hex.DecodeString("ff"))}},',
        '}'
      ].join('\n')
    ],
    [
      'empty Binary',
      '{ b: BinData(0, "") }',
      'filter := bson.D{{Key: "b", Value: bson.Binary{Subtype: 0, Data: []byte{}}}}'
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'filter := bson.D{{Key: "ts", Value: bson.Timestamp{T: 1, I: 2}}}'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      [
        'filter := bson.D{',
        '\t{Key: "r", Value: bson.Regex{Pattern: `a\\d+`, Options: "i"}},',
        '\t{Key: "g", Value: bson.Regex{Pattern: `x`, Options: "ms"}},',
        '\t{Key: "s", Value: bson.Regex{Pattern: `y`, Options: ""}},',
        '}'
      ].join('\n')
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      [
        'filter := bson.D{',
        '\t{Key: "r", Value: bson.Regex{Pattern: `"a"\\n`, Options: ""}},',
        '}'
      ].join('\n')
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      [
        'filter := bson.D{',
        '\t{Key: "a", Value: bson.MinKey{}},',
        '\t{Key: "b", Value: bson.MaxKey{}},',
        '}'
      ].join('\n')
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      [
        'filter := bson.D{',
        '\t{Key: "a", Value: nil},',
        '\t{Key: "b", Value: true},',
        '\t{Key: "c", Value: false},',
        '\t{Key: "d", Value: nil},',
        '}'
      ].join('\n')
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      [
        'filter := bson.D{',
        '\t{Key: "a.b", Value: bson.D{',
        '\t\t{Key: "x-y", Value: bson.A{',
        '\t\t\t1,',
        '\t\t\t"two",',
        '\t\t\tbson.D{{Key: "z", Value: bson.A{}}},',
        '\t\t}},',
        '\t\t{Key: "e", Value: bson.D{}},',
        '\t}},',
        '}'
      ].join('\n')
    ],
    [
      'strings needing escapes',
      "{ s: 'it\\'s \"q\" \\\\ \\n\\t\\u0001??=' }",
      'filter := bson.D{{Key: "s", Value: "it\'s \\"q\\" \\\\ \\n\\t\\u0001??="}}'
    ],
    [
      'Code',
      '{ c: Code("return 1"), w: Code("f()", { a: 1 }) }',
      [
        'filter := bson.D{',
        '\t{Key: "c", Value: bson.JavaScript("return 1")},',
        '\t{Key: "w", Value: bson.CodeWithScope{Code: "f()", Scope: bson.D{{Key: "a", Value: 1}}}},',
        '}'
      ].join('\n')
    ],
    ['Symbol', '{ s: Symbol("x") }', 'filter := bson.D{{Key: "s", Value: bson.Symbol("x")}}'],
    [
      'DBRef',
      '{ r: DBRef("users", 5, "app") }',
      [
        'filter := bson.D{',
        '\t{Key: "r", Value: bson.D{',
        '\t\t{Key: "$ref", Value: "users"},',
        '\t\t{Key: "$id", Value: 5},',
        '\t\t{Key: "$db", Value: "app"},',
        '\t}},',
        '}'
      ].join('\n')
    ]
  ])('%s', (_name, filter, expected) => {
    expect(filterOf(filter)).toBe(expected)
  })
})
