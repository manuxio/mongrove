import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindCppCode } from './cpp'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindCppCode(target, { ...empty, ...query }, comments)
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

describe('buildFindCppCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        '#include <iostream>',
        '',
        '#include <bsoncxx/builder/basic/document.hpp>',
        '#include <bsoncxx/builder/basic/kvp.hpp>',
        '#include <bsoncxx/json.hpp>',
        '#include <mongocxx/client.hpp>',
        '#include <mongocxx/instance.hpp>',
        '#include <mongocxx/uri.hpp>',
        '',
        'using bsoncxx::builder::basic::kvp;',
        'using bsoncxx::builder::basic::make_document;',
        '',
        'int main() {',
        '    mongocxx::instance instance{};',
        '',
        '    // Replace with your connection string.',
        '    mongocxx::client client{mongocxx::uri{"mongodb://localhost:27017"}};',
        '    auto collection = client["shop"]["orders"];',
        '',
        '    auto filter = make_document();',
        '',
        '    for (auto&& document : collection.find(filter.view())) {',
        '        std::cout << bsoncxx::to_json(document) << std::endl;',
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
        '#include <iostream>',
        '',
        '#include <bsoncxx/builder/basic/document.hpp>',
        '#include <bsoncxx/builder/basic/kvp.hpp>',
        '#include <bsoncxx/json.hpp>',
        '#include <mongocxx/client.hpp>',
        '#include <mongocxx/instance.hpp>',
        '#include <mongocxx/options/find.hpp>',
        '#include <mongocxx/uri.hpp>',
        '',
        'using bsoncxx::builder::basic::kvp;',
        'using bsoncxx::builder::basic::make_document;',
        '',
        'int main() {',
        '    mongocxx::instance instance{};',
        '',
        '    // Replace with your connection string.',
        '    mongocxx::client client{mongocxx::uri{"mongodb://localhost:27017"}};',
        '    auto collection = client["shop"]["orders"];',
        '',
        '    auto filter = make_document(kvp("status", "A"));',
        '    mongocxx::options::find opts{};',
        '    opts.projection(make_document(kvp("total", 1), kvp("_id", 0)));',
        '    opts.sort(make_document(',
        '        kvp("at", -1),',
        '        kvp("score", make_document(kvp("$meta", "textScore")))',
        '    ));',
        '    opts.skip(10);',
        '    opts.limit(5);',
        '',
        '    for (auto&& document : collection.find(filter.view(), opts)) {',
        '        std::cout << bsoncxx::to_json(document) << std::endl;',
        '    }',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindCppCode({ database: 'my "db"', collection: 'a\\b' }, empty, comments)
    expect(program).toContain('    auto collection = client["my \\"db\\""]["a\\\\b"];')
  })

  it('writes a comment instead of a field that does not parse', () => {
    expect(code({ filter: '{ a: ', projection: '{ b: x }', sort: '{ c: 1 }', limit: 2 })).toBe(
      [
        '#include <iostream>',
        '',
        '#include <bsoncxx/builder/basic/document.hpp>',
        '#include <bsoncxx/builder/basic/kvp.hpp>',
        '#include <bsoncxx/json.hpp>',
        '#include <mongocxx/client.hpp>',
        '#include <mongocxx/instance.hpp>',
        '#include <mongocxx/options/find.hpp>',
        '#include <mongocxx/uri.hpp>',
        '',
        'using bsoncxx::builder::basic::kvp;',
        'using bsoncxx::builder::basic::make_document;',
        '',
        'int main() {',
        '    mongocxx::instance instance{};',
        '',
        '    // Replace with your connection string.',
        '    mongocxx::client client{mongocxx::uri{"mongodb://localhost:27017"}};',
        '    auto collection = client["shop"]["orders"];',
        '',
        '    // The filter has a syntax error.',
        '    auto filter = make_document();',
        '    // The projection has a syntax error.',
        '    mongocxx::options::find opts{};',
        '    opts.sort(make_document(kvp("c", 1)));',
        '    opts.limit(2);',
        '',
        '    for (auto&& document : collection.find(filter.view(), opts)) {',
        '        std::cout << bsoncxx::to_json(document) << std::endl;',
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
        '#include <chrono>',
        '#include <cstdint>',
        '#include <iostream>',
        '#include <limits>',
        '',
        '#include <bsoncxx/builder/basic/array.hpp>',
        '#include <bsoncxx/builder/basic/document.hpp>',
        '#include <bsoncxx/builder/basic/kvp.hpp>',
        '#include <bsoncxx/decimal128.hpp>',
        '#include <bsoncxx/json.hpp>',
        '#include <bsoncxx/oid.hpp>',
        '#include <bsoncxx/types.hpp>',
        '#include <mongocxx/client.hpp>',
        '#include <mongocxx/instance.hpp>',
        '#include <mongocxx/uri.hpp>',
        '',
        'using bsoncxx::builder::basic::kvp;',
        'using bsoncxx::builder::basic::make_array;',
        'using bsoncxx::builder::basic::make_document;'
      ].join('\n')
    )
    expect(headerOf('{ a: 1 }')).toBe(
      [
        '#include <iostream>',
        '',
        '#include <bsoncxx/builder/basic/document.hpp>',
        '#include <bsoncxx/builder/basic/kvp.hpp>',
        '#include <bsoncxx/json.hpp>',
        '#include <mongocxx/client.hpp>',
        '#include <mongocxx/instance.hpp>',
        '#include <mongocxx/uri.hpp>',
        '',
        'using bsoncxx::builder::basic::kvp;',
        'using bsoncxx::builder::basic::make_document;'
      ].join('\n')
    )
  })
})

describe('C++ BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      [
        'auto filter = make_document(',
        '    kvp("_id", bsoncxx::oid{"5f1d7f3e9b1e8a3d4c2b1a09"})',
        ');'
      ].join('\n')
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      [
        'auto filter = make_document(',
        '    kvp("at", bsoncxx::types::b_date{std::chrono::milliseconds{1704164645678}} /* 2024-01-02T03:04:05.678Z */)',
        ');'
      ].join('\n')
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      [
        'auto filter = make_document(',
        '    kvp("at", bsoncxx::types::b_date{std::chrono::milliseconds{1706745600000}} /* 2024-02-01T00:00:00.000Z */)',
        ');'
      ].join('\n')
    ],
    [
      'Date outside years 1-9999',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      [
        'auto filter = make_document(',
        '    kvp("at", bsoncxx::types::b_date{std::chrono::milliseconds{-62154086400000}} /* 0000-06-01T00:00:00.000Z */)',
        ');'
      ].join('\n')
    ],
    [
      'Int32',
      '{ a: 5, b: NumberInt(-7) }',
      'auto filter = make_document(kvp("a", 5), kvp("b", -7));'
    ],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      [
        'auto filter = make_document(',
        '    kvp("a", 1.0),',
        '    kvp("b", 1.5),',
        '    kvp("c", 3000000000.0),',
        '    kvp("d", -0.0),',
        '    kvp("e", 1e+21)',
        ');'
      ].join('\n')
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      [
        'auto filter = make_document(',
        '    kvp("a", std::numeric_limits<double>::quiet_NaN()),',
        '    kvp("b", std::numeric_limits<double>::infinity()),',
        '    kvp("c", -std::numeric_limits<double>::infinity())',
        ');'
      ].join('\n')
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      [
        'auto filter = make_document(',
        '    kvp("a", bsoncxx::types::b_int64{5}),',
        '    kvp("b", bsoncxx::types::b_int64{9007199254740993})',
        ');'
      ].join('\n')
    ],
    [
      'Int64 minimum',
      '{ a: NumberLong("-9223372036854775808") }',
      [
        'auto filter = make_document(',
        '    kvp("a", bsoncxx::types::b_int64{std::numeric_limits<std::int64_t>::min()})',
        ');'
      ].join('\n')
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      [
        'auto filter = make_document(',
        '    kvp("a", bsoncxx::types::b_decimal128{bsoncxx::decimal128{"1.10"}})',
        ');'
      ].join('\n')
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      [
        'const std::uint8_t binary_1[] = {',
        '    0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x01, 0x23, 0x45, 0x67,',
        '    0x89, 0xab, 0xcd, 0xef',
        '};',
        'auto filter = make_document(',
        '    kvp("u", bsoncxx::types::b_binary{bsoncxx::binary_sub_type::k_uuid, sizeof binary_1, binary_1})',
        ');'
      ].join('\n')
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      [
        'const std::uint8_t binary_1[] = {0x01, 0x02};',
        'const std::uint8_t binary_2[] = {0xff};',
        'auto filter = make_document(',
        '    kvp("b", bsoncxx::types::b_binary{bsoncxx::binary_sub_type::k_md5, sizeof binary_1, binary_1}),',
        '    kvp("c", bsoncxx::types::b_binary{bsoncxx::binary_sub_type::k_binary, sizeof binary_2, binary_2})',
        ');'
      ].join('\n')
    ],
    [
      'empty Binary',
      '{ b: BinData(0, "") }',
      [
        'const std::uint8_t binary_1[1] = {};',
        'auto filter = make_document(',
        '    kvp("b", bsoncxx::types::b_binary{bsoncxx::binary_sub_type::k_binary, 0, binary_1})',
        ');'
      ].join('\n')
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'auto filter = make_document(kvp("ts", bsoncxx::types::b_timestamp{2, 1}));'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      [
        'auto filter = make_document(',
        '    kvp("r", bsoncxx::types::b_regex{R"(a\\d+)", "i"}),',
        '    kvp("g", bsoncxx::types::b_regex{"x", "ms"}),',
        '    kvp("s", bsoncxx::types::b_regex{"y"})',
        ');'
      ].join('\n')
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      'auto filter = make_document(kvp("r", bsoncxx::types::b_regex{R"("a"\\n)"}));'
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      [
        'auto filter = make_document(',
        '    kvp("a", bsoncxx::types::b_minkey{}),',
        '    kvp("b", bsoncxx::types::b_maxkey{})',
        ');'
      ].join('\n')
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      [
        'auto filter = make_document(',
        '    kvp("a", bsoncxx::types::b_null{}),',
        '    kvp("b", true),',
        '    kvp("c", false),',
        '    kvp("d", bsoncxx::types::b_null{})',
        ');'
      ].join('\n')
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      [
        'auto filter = make_document(',
        '    kvp("a.b", make_document(',
        '        kvp("x-y", make_array(',
        '            1,',
        '            "two",',
        '            make_document(kvp("z", make_array()))',
        '        )),',
        '        kvp("e", make_document())',
        '    ))',
        ');'
      ].join('\n')
    ],
    [
      'strings needing escapes',
      "{ s: 'it\\'s \"q\" \\\\ \\n\\t\\u0001??=' }",
      'auto filter = make_document(kvp("s", "it\'s \\"q\\" \\\\ \\n\\t\\001?\\?="));'
    ],
    [
      'Code',
      '{ c: Code("return 1"), w: Code("f()", { a: 1 }) }',
      [
        'auto filter = make_document(',
        '    kvp("c", bsoncxx::types::b_code{"return 1"}),',
        '    kvp("w", bsoncxx::types::b_codewscope{"f()", make_document(kvp("a", 1)).view()})',
        ');'
      ].join('\n')
    ],
    [
      'Symbol',
      '{ s: Symbol("x") }',
      'auto filter = make_document(kvp("s", bsoncxx::types::b_symbol{"x"}));'
    ],
    [
      'DBRef',
      '{ r: DBRef("users", 5, "app") }',
      [
        'auto filter = make_document(',
        '    kvp("r", make_document(',
        '        kvp("$ref", "users"),',
        '        kvp("$id", 5),',
        '        kvp("$db", "app")',
        '    ))',
        ');'
      ].join('\n')
    ]
  ])('%s', (_name, filter, expected) => {
    expect(filterOf(filter)).toBe(expected)
  })
})
