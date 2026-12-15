import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindPhpCode, phpString } from './php'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindPhpCode(target, { ...empty, ...query }, comments)
}

/** The `use` lines and the `$filter = …;` statement. */
function filterOf(filter: string): [string, string] {
  const lines = code({ filter }).split('\n')
  const uses = lines.filter((line) => line.startsWith('use '))
  const start = lines.findIndex((line) => line.startsWith('$filter = '))
  const end = lines[start]?.endsWith('[') ? lines.indexOf('];', start) : start
  return [uses.join('\n'), lines.slice(start, end + 1).join('\n')]
}

describe('buildFindPhpCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        '<?php',
        '',
        "require 'vendor/autoload.php';",
        '',
        'use MongoDB\\Client;',
        '',
        '// Replace with your connection string.',
        "$client = new Client('mongodb://localhost:27017');",
        "$collection = $client->selectCollection('shop', 'orders');",
        '',
        '$filter = [];',
        '',
        '$cursor = $collection->find($filter);',
        'foreach ($cursor as $document) {',
        '    var_dump($document);',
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
        '<?php',
        '',
        "require 'vendor/autoload.php';",
        '',
        'use MongoDB\\Client;',
        '',
        '// Replace with your connection string.',
        "$client = new Client('mongodb://localhost:27017');",
        "$collection = $client->selectCollection('shop', 'orders');",
        '',
        "$filter = ['status' => 'A'];",
        '$options = [',
        "    'projection' => ['total' => 1, '_id' => 0],",
        "    'sort' => ['at' => -1],",
        "    'skip' => 10,",
        "    'limit' => 5,",
        '];',
        '',
        '$cursor = $collection->find($filter, $options);',
        'foreach ($cursor as $document) {',
        '    var_dump($document);',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindPhpCode({ database: "it's", collection: 'a\\b' }, empty, comments)
    expect(program).toContain("$client->selectCollection('it\\'s', 'a\\\\b');")
  })

  it('writes a comment instead of a field that does not parse', () => {
    const lines = code({ filter: '{ a: ', projection: '{ b: 1 }', sort: '{ c: x }' }).split('\n')
    expect(lines.slice(10, 16)).toEqual([
      '// The filter has a syntax error.',
      '$filter = [];',
      '// The sort has a syntax error.',
      "$options = ['projection' => ['b' => 1]];",
      '',
      '$cursor = $collection->find($filter, $options);'
    ])
  })
})

describe('PHP BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      'use MongoDB\\BSON\\ObjectId;',
      "$filter = ['_id' => new ObjectId('5f1d7f3e9b1e8a3d4c2b1a09')];"
    ],
    [
      'Date',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      'use MongoDB\\BSON\\UTCDateTime;',
      [
        '$filter = [',
        "    'at' => new UTCDateTime(1704164645678) /* 2024-01-02T03:04:05.678Z */,",
        '];'
      ].join('\n')
    ],
    ['Int32', '{ a: 5, b: NumberInt(-7) }', '', "$filter = ['a' => 5, 'b' => -7];"],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0) }',
      '',
      "$filter = ['a' => 1.0, 'b' => 1.5, 'c' => 3000000000.0, 'd' => -0.0];"
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      '',
      "$filter = ['a' => NAN, 'b' => INF, 'c' => -INF];"
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      'use MongoDB\\BSON\\Int64;',
      "$filter = ['a' => new Int64(5), 'b' => new Int64('9007199254740993')];"
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      'use MongoDB\\BSON\\Decimal128;',
      "$filter = ['a' => new Decimal128('1.10')];"
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      'use MongoDB\\BSON\\Binary;',
      [
        '$filter = [',
        "    'u' => new Binary(hex2bin('0123456789abcdef0123456789abcdef'), Binary::TYPE_UUID),",
        '];'
      ].join('\n')
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI=") }',
      'use MongoDB\\BSON\\Binary;',
      "$filter = ['b' => new Binary(hex2bin('0102'), 5)];"
    ],
    [
      'generic Binary',
      '{ c: BinData(0, "/w==") }',
      'use MongoDB\\BSON\\Binary;',
      "$filter = ['c' => new Binary(hex2bin('ff'), Binary::TYPE_GENERIC)];"
    ],
    [
      'Timestamp (increment first)',
      '{ ts: Timestamp(1, 2) }',
      'use MongoDB\\BSON\\Timestamp;',
      "$filter = ['ts' => new Timestamp(2, 1)];"
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      'use MongoDB\\BSON\\Regex;',
      [
        '$filter = [',
        "    'r' => new Regex('a\\\\d+', 'i'),",
        "    'g' => new Regex('x', 'ms'),",
        "    's' => new Regex('y'),",
        '];'
      ].join('\n')
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      'use MongoDB\\BSON\\MaxKey;\nuse MongoDB\\BSON\\MinKey;',
      "$filter = ['a' => new MinKey(), 'b' => new MaxKey()];"
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      '',
      "$filter = ['a' => null, 'b' => true, 'c' => false, 'd' => null];"
    ],
    [
      'nested documents, arrays and list-like documents',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {}, l: { "0": 1, "1": 2 } } }',
      '',
      [
        '$filter = [',
        "    'a.b' => [",
        "        'x-y' => [1, 'two', ['z' => []]],",
        "        'e' => (object) [],",
        "        'l' => (object) ['0' => 1, '1' => 2],",
        '    ],',
        '];'
      ].join('\n')
    ],
    [
      'strings needing escapes',
      `{ s: 'it\\'s \\\\', t: 'l1\\nl2 $x "q"' }`,
      '',
      `$filter = ['s' => 'it\\'s \\\\', 't' => "l1\\nl2 \\$x \\"q\\""];`
    ],
    [
      'Code',
      '{ c: Code("return 1", { a: 1 }) }',
      'use MongoDB\\BSON\\Javascript;',
      "$filter = ['c' => new Javascript('return 1', ['a' => 1])];"
    ]
  ])('%s', (_name, filter, uses, expected) => {
    const [useLines, statement] = filterOf(filter)
    expect(useLines).toBe(uses === '' ? 'use MongoDB\\Client;' : `${uses}\nuse MongoDB\\Client;`)
    expect(statement).toBe(expected)
  })
})

describe('phpString', () => {
  it('uses double quotes only for control characters', () => {
    expect(phpString("a'b\\c$d")).toBe("'a\\'b\\\\c$d'")
    expect(phpString('a\tb\u0001"$')).toBe('"a\\tb\\x01\\"\\$"')
  })
})
