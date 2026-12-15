import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindCCode } from './c'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindCCode(target, { ...empty, ...query }, comments)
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
    .map((line) => line.replace(/^ {4}/, ''))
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

describe('buildFindCCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        '#include <stdio.h>',
        '',
        '#include <mongoc/mongoc.h>',
        '',
        'int main(void)',
        '{',
        '    mongoc_init();',
        '',
        '    // Replace with your connection string.',
        '    mongoc_client_t *client = mongoc_client_new("mongodb://localhost:27017");',
        '    mongoc_collection_t *collection =',
        '        mongoc_client_get_collection(client, "shop", "orders");',
        '',
        '    bson_t *filter = bson_new();',
        '',
        '    mongoc_cursor_t *cursor =',
        '        mongoc_collection_find_with_opts(collection, filter, NULL, NULL);',
        '    const bson_t *document;',
        '    while (mongoc_cursor_next(cursor, &document)) {',
        '        char *json = bson_as_relaxed_extended_json(document, NULL);',
        '        printf("%s\\n", json);',
        '        bson_free(json);',
        '    }',
        '',
        '    bson_error_t error;',
        '    if (mongoc_cursor_error(cursor, &error)) {',
        '        fprintf(stderr, "%s\\n", error.message);',
        '    }',
        '',
        '    mongoc_cursor_destroy(cursor);',
        '    bson_destroy(filter);',
        '    mongoc_collection_destroy(collection);',
        '    mongoc_client_destroy(client);',
        '    mongoc_cleanup();',
        '    return 0;',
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
        '#include <stdio.h>',
        '',
        '#include <mongoc/mongoc.h>',
        '',
        'int main(void)',
        '{',
        '    mongoc_init();',
        '',
        '    // Replace with your connection string.',
        '    mongoc_client_t *client = mongoc_client_new("mongodb://localhost:27017");',
        '    mongoc_collection_t *collection =',
        '        mongoc_client_get_collection(client, "shop", "orders");',
        '',
        '    bson_t *filter = BCON_NEW("status", BCON_UTF8("A"));',
        '    bson_t *opts = BCON_NEW(',
        '        "projection", "{", "total", BCON_INT32(1), "_id", BCON_INT32(0), "}",',
        '        "sort", "{",',
        '            "at", BCON_INT32(-1),',
        '            "score", "{", "$meta", BCON_UTF8("textScore"), "}",',
        '        "}",',
        '        "skip", BCON_INT64(10),',
        '        "limit", BCON_INT64(5));',
        '',
        '    mongoc_cursor_t *cursor =',
        '        mongoc_collection_find_with_opts(collection, filter, opts, NULL);',
        '    const bson_t *document;',
        '    while (mongoc_cursor_next(cursor, &document)) {',
        '        char *json = bson_as_relaxed_extended_json(document, NULL);',
        '        printf("%s\\n", json);',
        '        bson_free(json);',
        '    }',
        '',
        '    bson_error_t error;',
        '    if (mongoc_cursor_error(cursor, &error)) {',
        '        fprintf(stderr, "%s\\n", error.message);',
        '    }',
        '',
        '    mongoc_cursor_destroy(cursor);',
        '    bson_destroy(opts);',
        '    bson_destroy(filter);',
        '    mongoc_collection_destroy(collection);',
        '    mongoc_client_destroy(client);',
        '    mongoc_cleanup();',
        '    return 0;',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindCCode({ database: 'my "db"', collection: 'a\\b' }, empty, comments)
    expect(program).toContain(
      '        mongoc_client_get_collection(client, "my \\"db\\"", "a\\\\b");'
    )
  })

  it('writes a comment instead of a field that does not parse', () => {
    expect(code({ filter: '{ a: ', projection: '{ b: x }', sort: '{ c: 1 }', limit: 2 })).toBe(
      [
        '#include <stdio.h>',
        '',
        '#include <mongoc/mongoc.h>',
        '',
        'int main(void)',
        '{',
        '    mongoc_init();',
        '',
        '    // Replace with your connection string.',
        '    mongoc_client_t *client = mongoc_client_new("mongodb://localhost:27017");',
        '    mongoc_collection_t *collection =',
        '        mongoc_client_get_collection(client, "shop", "orders");',
        '',
        '    // The filter has a syntax error.',
        '    bson_t *filter = bson_new();',
        '    // The projection has a syntax error.',
        '    bson_t *opts = BCON_NEW(',
        '        "sort", "{", "c", BCON_INT32(1), "}",',
        '        "limit", BCON_INT64(2));',
        '',
        '    mongoc_cursor_t *cursor =',
        '        mongoc_collection_find_with_opts(collection, filter, opts, NULL);',
        '    const bson_t *document;',
        '    while (mongoc_cursor_next(cursor, &document)) {',
        '        char *json = bson_as_relaxed_extended_json(document, NULL);',
        '        printf("%s\\n", json);',
        '        bson_free(json);',
        '    }',
        '',
        '    bson_error_t error;',
        '    if (mongoc_cursor_error(cursor, &error)) {',
        '        fprintf(stderr, "%s\\n", error.message);',
        '    }',
        '',
        '    mongoc_cursor_destroy(cursor);',
        '    bson_destroy(opts);',
        '    bson_destroy(filter);',
        '    mongoc_collection_destroy(collection);',
        '    mongoc_client_destroy(client);',
        '    mongoc_cleanup();',
        '    return 0;',
        '}',
        ''
      ].join('\n')
    )
  })

  it('imports only what is used', () => {
    const filter =
      '{ a: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), b: NumberLong(1), c: NumberDecimal("1"), d: ISODate("2024-01-01T00:00:00Z"), e: MinKey(), f: MaxKey(), g: Timestamp(1, 2), h: /x/, i: Code("y", { s: 1 }), j: UUID("0123456789abcdef0123456789abcdef"), k: BinData(0, "AQI="), l: NaN, m: [1], n: Symbol("z"), o: DBRef("u", 1) }'
    expect(headerOf(filter)).toBe(
      ['#include <math.h>', '#include <stdio.h>', '', '#include <mongoc/mongoc.h>'].join('\n')
    )
    expect(headerOf('{ a: 1 }')).toBe(
      ['#include <stdio.h>', '', '#include <mongoc/mongoc.h>'].join('\n')
    )
  })
})

describe('C BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      [
        'bson_oid_t oid_1;',
        'bson_oid_init_from_string(&oid_1, "5f1d7f3e9b1e8a3d4c2b1a09");',
        'bson_t *filter = BCON_NEW("_id", BCON_OID(&oid_1));'
      ].join('\n')
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "at", BCON_DATE_TIME(1704164645678) /* 2024-01-02T03:04:05.678Z */);'
      ].join('\n')
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "at", BCON_DATE_TIME(1706745600000) /* 2024-02-01T00:00:00.000Z */);'
      ].join('\n')
    ],
    [
      'Date outside years 1-9999',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "at", BCON_DATE_TIME(-62154086400000) /* 0000-06-01T00:00:00.000Z */);'
      ].join('\n')
    ],
    [
      'Int32',
      '{ a: 5, b: NumberInt(-7) }',
      'bson_t *filter = BCON_NEW("a", BCON_INT32(5), "b", BCON_INT32(-7));'
    ],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "a", BCON_DOUBLE(1.0),',
        '    "b", BCON_DOUBLE(1.5),',
        '    "c", BCON_DOUBLE(3000000000.0),',
        '    "d", BCON_DOUBLE(-0.0),',
        '    "e", BCON_DOUBLE(1e+21));'
      ].join('\n')
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "a", BCON_DOUBLE(NAN),',
        '    "b", BCON_DOUBLE(INFINITY),',
        '    "c", BCON_DOUBLE(-INFINITY));'
      ].join('\n')
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "a", BCON_INT64(5),',
        '    "b", BCON_INT64(9007199254740993));'
      ].join('\n')
    ],
    [
      'Int64 minimum',
      '{ a: NumberLong("-9223372036854775808") }',
      'bson_t *filter = BCON_NEW("a", BCON_INT64(INT64_MIN));'
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      [
        'bson_decimal128_t decimal_1;',
        'bson_decimal128_from_string("1.10", &decimal_1);',
        'bson_t *filter = BCON_NEW("a", BCON_DECIMAL128(&decimal_1));'
      ].join('\n')
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      [
        'const uint8_t binary_1[] = {',
        '    0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23, 0x45, 0x67,',
        '    0x89, 0xab, 0xcd, 0xef',
        '};',
        'bson_t *filter = BCON_NEW(',
        '    "u", BCON_BIN(BSON_SUBTYPE_UUID, binary_1, sizeof binary_1));'
      ].join('\n')
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      [
        'const uint8_t binary_1[] = {0x01, 0x02};',
        'const uint8_t binary_2[] = {0xff};',
        'bson_t *filter = BCON_NEW(',
        '    "b", BCON_BIN(BSON_SUBTYPE_MD5, binary_1, sizeof binary_1),',
        '    "c", BCON_BIN(BSON_SUBTYPE_BINARY, binary_2, sizeof binary_2));'
      ].join('\n')
    ],
    [
      'empty Binary',
      '{ b: BinData(0, "") }',
      [
        'const uint8_t binary_1[1] = {0};',
        'bson_t *filter = BCON_NEW("b", BCON_BIN(BSON_SUBTYPE_BINARY, binary_1, 0));'
      ].join('\n')
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'bson_t *filter = BCON_NEW("ts", BCON_TIMESTAMP(1, 2));'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "r", BCON_REGEX("a\\\\d+", "i"),',
        '    "g", BCON_REGEX("x", "ms"),',
        '    "s", BCON_REGEX("y", ""));'
      ].join('\n')
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      'bson_t *filter = BCON_NEW("r", BCON_REGEX("\\"a\\"\\\\n", ""));'
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      'bson_t *filter = BCON_NEW("a", BCON_MINKEY, "b", BCON_MAXKEY);'
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "a", BCON_NULL,',
        '    "b", BCON_BOOL(true),',
        '    "c", BCON_BOOL(false),',
        '    "d", BCON_NULL);'
      ].join('\n')
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "a.b", "{",',
        '        "x-y", "[",',
        '            BCON_INT32(1),',
        '            BCON_UTF8("two"),',
        '            "{", "z", "[", "]", "}",',
        '        "]",',
        '        "e", "{", "}",',
        '    "}");'
      ].join('\n')
    ],
    [
      'strings needing escapes',
      "{ s: 'it\\'s \"q\" \\\\ \\n\\t\\u0001??=' }",
      'bson_t *filter = BCON_NEW("s", BCON_UTF8("it\'s \\"q\\" \\\\ \\n\\t\\001?\\?="));'
    ],
    [
      'Code',
      '{ c: Code("return 1"), w: Code("f()", { a: 1 }) }',
      [
        'bson_t *scope_1 = BCON_NEW("a", BCON_INT32(1));',
        'bson_t *filter = BCON_NEW(',
        '    "c", BCON_CODE("return 1"),',
        '    "w", BCON_CODEWSCOPE("f()", scope_1));'
      ].join('\n')
    ],
    ['Symbol', '{ s: Symbol("x") }', 'bson_t *filter = BCON_NEW("s", BCON_SYMBOL("x"));'],
    [
      'DBRef',
      '{ r: DBRef("users", 5, "app") }',
      [
        'bson_t *filter = BCON_NEW(',
        '    "r", "{",',
        '        "$ref", BCON_UTF8("users"),',
        '        "$id", BCON_INT32(5),',
        '        "$db", BCON_UTF8("app"),',
        '    "}");'
      ].join('\n')
    ]
  ])('%s', (_name, filter, expected) => {
    expect(filterOf(filter)).toBe(expected)
  })
})
