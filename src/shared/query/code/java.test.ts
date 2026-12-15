import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindJavaCode } from './java'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindJavaCode(target, { ...empty, ...query }, comments)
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
    .map((line) => line.replace(/^ {12}/, ''))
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

describe('buildFindJavaCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        'import com.mongodb.client.FindIterable;',
        'import com.mongodb.client.MongoClient;',
        'import com.mongodb.client.MongoClients;',
        'import com.mongodb.client.MongoCollection;',
        'import org.bson.Document;',
        '',
        'public class Main {',
        '    public static void main(String[] args) {',
        '        // Replace with your connection string.',
        '        try (MongoClient client = MongoClients.create("mongodb://localhost:27017")) {',
        '            MongoCollection<Document> collection = client',
        '                    .getDatabase("shop")',
        '                    .getCollection("orders");',
        '',
        '            Document filter = new Document();',
        '',
        '            FindIterable<Document> documents = collection.find(filter);',
        '            for (Document document : documents) {',
        '                System.out.println(document.toJson());',
        '            }',
        '        }',
        '    }',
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
        'import com.mongodb.client.FindIterable;',
        'import com.mongodb.client.MongoClient;',
        'import com.mongodb.client.MongoClients;',
        'import com.mongodb.client.MongoCollection;',
        'import org.bson.Document;',
        '',
        'public class Main {',
        '    public static void main(String[] args) {',
        '        // Replace with your connection string.',
        '        try (MongoClient client = MongoClients.create("mongodb://localhost:27017")) {',
        '            MongoCollection<Document> collection = client',
        '                    .getDatabase("shop")',
        '                    .getCollection("orders");',
        '',
        '            Document filter = new Document("status", "A");',
        '            Document projection = new Document("total", 1).append("_id", 0);',
        '            Document sort = new Document("at", -1)',
        '                    .append("score", new Document("$meta", "textScore"));',
        '',
        '            FindIterable<Document> documents = collection.find(filter)',
        '                    .projection(projection)',
        '                    .sort(sort)',
        '                    .skip(10)',
        '                    .limit(5);',
        '            for (Document document : documents) {',
        '                System.out.println(document.toJson());',
        '            }',
        '        }',
        '    }',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindJavaCode({ database: 'my "db"', collection: 'a\\b' }, empty, comments)
    expect(program).toContain('.getDatabase("my \\"db\\"")')
    expect(program).toContain('.getCollection("a\\\\b");')
  })

  it('writes a comment instead of a field that does not parse', () => {
    expect(code({ filter: '{ a: ', projection: '{ b: x }', sort: '{ c: 1 }', limit: 2 })).toBe(
      [
        'import com.mongodb.client.FindIterable;',
        'import com.mongodb.client.MongoClient;',
        'import com.mongodb.client.MongoClients;',
        'import com.mongodb.client.MongoCollection;',
        'import org.bson.Document;',
        '',
        'public class Main {',
        '    public static void main(String[] args) {',
        '        // Replace with your connection string.',
        '        try (MongoClient client = MongoClients.create("mongodb://localhost:27017")) {',
        '            MongoCollection<Document> collection = client',
        '                    .getDatabase("shop")',
        '                    .getCollection("orders");',
        '',
        '            // The filter has a syntax error.',
        '            Document filter = new Document();',
        '            // The projection has a syntax error.',
        '            Document sort = new Document("c", 1);',
        '',
        '            FindIterable<Document> documents = collection.find(filter).sort(sort).limit(2);',
        '            for (Document document : documents) {',
        '                System.out.println(document.toJson());',
        '            }',
        '        }',
        '    }',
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
        'import com.mongodb.DBRef;',
        'import com.mongodb.client.FindIterable;',
        'import com.mongodb.client.MongoClient;',
        'import com.mongodb.client.MongoClients;',
        'import com.mongodb.client.MongoCollection;',
        'import java.time.Instant;',
        'import java.util.Arrays;',
        'import java.util.Base64;',
        'import java.util.Date;',
        'import java.util.UUID;',
        'import org.bson.BsonBinary;',
        'import org.bson.BsonRegularExpression;',
        'import org.bson.BsonTimestamp;',
        'import org.bson.Document;',
        'import org.bson.types.Binary;',
        'import org.bson.types.CodeWithScope;',
        'import org.bson.types.Decimal128;',
        'import org.bson.types.MaxKey;',
        'import org.bson.types.MinKey;',
        'import org.bson.types.ObjectId;',
        'import org.bson.types.Symbol;'
      ].join('\n')
    )
    expect(headerOf('{ a: 1 }')).toBe(
      [
        'import com.mongodb.client.FindIterable;',
        'import com.mongodb.client.MongoClient;',
        'import com.mongodb.client.MongoClients;',
        'import com.mongodb.client.MongoCollection;',
        'import org.bson.Document;'
      ].join('\n')
    )
  })
})

describe('Java BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      'Document filter = new Document("_id", new ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"));'
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      'Document filter = new Document("at", Date.from(Instant.parse("2024-01-02T03:04:05.678Z")));'
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      'Document filter = new Document("at", Date.from(Instant.parse("2024-02-01T00:00:00.000Z")));'
    ],
    [
      'Date outside years 1-9999',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      'Document filter = new Document("at", Date.from(Instant.parse("0000-06-01T00:00:00.000Z")));'
    ],
    [
      'Int32',
      '{ a: 5, b: NumberInt(-7) }',
      'Document filter = new Document("a", 5).append("b", -7);'
    ],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      [
        'Document filter = new Document("a", 1.0)',
        '        .append("b", 1.5)',
        '        .append("c", 3000000000.0)',
        '        .append("d", -0.0)',
        '        .append("e", 1e+21);'
      ].join('\n')
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      [
        'Document filter = new Document("a", Double.NaN)',
        '        .append("b", Double.POSITIVE_INFINITY)',
        '        .append("c", Double.NEGATIVE_INFINITY);'
      ].join('\n')
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      'Document filter = new Document("a", 5L).append("b", 9007199254740993L);'
    ],
    [
      'Int64 minimum',
      '{ a: NumberLong("-9223372036854775808") }',
      'Document filter = new Document("a", -9223372036854775808L);'
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      'Document filter = new Document("a", Decimal128.parse("1.10"));'
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      'Document filter = new Document("u", new BsonBinary(UUID.fromString("01234567-89ab-cdef-0123-456789abcdef")));'
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      [
        'Document filter = new Document("b", new Binary((byte) 5, Base64.getDecoder().decode("AQI=")))',
        '        .append("c", new Binary(Base64.getDecoder().decode("/w==")));'
      ].join('\n')
    ],
    [
      'empty Binary',
      '{ b: BinData(0, "") }',
      'Document filter = new Document("b", new Binary(Base64.getDecoder().decode("")));'
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'Document filter = new Document("ts", new BsonTimestamp(1, 2));'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      [
        'Document filter = new Document("r", new BsonRegularExpression("a\\\\d+", "i"))',
        '        .append("g", new BsonRegularExpression("x", "ms"))',
        '        .append("s", new BsonRegularExpression("y"));'
      ].join('\n')
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      'Document filter = new Document("r", new BsonRegularExpression("\\"a\\"\\\\n"));'
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      'Document filter = new Document("a", new MinKey()).append("b", new MaxKey());'
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      [
        'Document filter = new Document("a", null)',
        '        .append("b", true)',
        '        .append("c", false)',
        '        .append("d", null);'
      ].join('\n')
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      [
        'Document filter = new Document("a.b", new Document("x-y", Arrays.asList(',
        '                1,',
        '                "two",',
        '                new Document("z", Arrays.asList())))',
        '                .append("e", new Document()));'
      ].join('\n')
    ],
    [
      'strings needing escapes',
      "{ s: 'it\\'s \"q\" \\\\ \\n\\t\\u0001??=' }",
      'Document filter = new Document("s", "it\'s \\"q\\" \\\\ \\n\\t\\u0001??=");'
    ],
    [
      'Code',
      '{ c: Code("return 1"), w: Code("f()", { a: 1 }) }',
      [
        'Document filter = new Document("c", new Code("return 1"))',
        '        .append("w", new CodeWithScope("f()", new Document("a", 1)));'
      ].join('\n')
    ],
    ['Symbol', '{ s: Symbol("x") }', 'Document filter = new Document("s", new Symbol("x"));'],
    [
      'DBRef',
      '{ r: DBRef("users", 5, "app") }',
      'Document filter = new Document("r", new DBRef("app", "users", 5));'
    ]
  ])('%s', (_name, filter, expected) => {
    expect(filterOf(filter)).toBe(expected)
  })
})
