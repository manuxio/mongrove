import { describe, expect, it } from 'vitest'
import type { QueryText } from '../../types/query'
import { buildFindRustCode } from './rust'

const target = { database: 'shop', collection: 'orders' }
const empty: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }
const comments = {
  connectionString: 'Replace with your connection string.',
  invalidField: (field: string) => `The ${field} has a syntax error.`
}

function code(query: Partial<QueryText>): string {
  return buildFindRustCode(target, { ...empty, ...query }, comments)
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

describe('buildFindRustCode', () => {
  it('prints a complete program for an empty query', () => {
    expect(code({})).toBe(
      [
        'use mongodb::bson::{doc, Document};',
        'use mongodb::Client;',
        '',
        '#[tokio::main]',
        'async fn main() -> mongodb::error::Result<()> {',
        '    // Replace with your connection string.',
        '    let client = Client::with_uri_str("mongodb://localhost:27017").await?;',
        '    let collection = client.database("shop").collection::<Document>("orders");',
        '',
        '    let filter = doc! {};',
        '',
        '    let mut cursor = collection.find(filter).await?;',
        '    while cursor.advance().await? {',
        '        println!("{}", cursor.deserialize_current()?);',
        '    }',
        '    Ok(())',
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
        'use mongodb::bson::{doc, Document};',
        'use mongodb::Client;',
        '',
        '#[tokio::main]',
        'async fn main() -> mongodb::error::Result<()> {',
        '    // Replace with your connection string.',
        '    let client = Client::with_uri_str("mongodb://localhost:27017").await?;',
        '    let collection = client.database("shop").collection::<Document>("orders");',
        '',
        '    let filter = doc! { "status": "A" };',
        '    let projection = doc! { "total": 1, "_id": 0 };',
        '    let sort = doc! { "at": -1, "score": { "$meta": "textScore" } };',
        '',
        '    let mut cursor = collection',
        '        .find(filter)',
        '        .projection(projection)',
        '        .sort(sort)',
        '        .skip(10)',
        '        .limit(5)',
        '        .await?;',
        '    while cursor.advance().await? {',
        '        println!("{}", cursor.deserialize_current()?);',
        '    }',
        '    Ok(())',
        '}',
        ''
      ].join('\n')
    )
  })

  it('escapes database and collection names', () => {
    const program = buildFindRustCode({ database: 'my "db"', collection: 'a\\b' }, empty, comments)
    expect(program).toContain('.database("my \\"db\\"")')
    expect(program).toContain('.collection::<Document>("a\\\\b");')
  })

  it('writes a comment instead of a field that does not parse', () => {
    expect(code({ filter: '{ a: ', projection: '{ b: x }', sort: '{ c: 1 }', limit: 2 })).toBe(
      [
        'use mongodb::bson::{doc, Document};',
        'use mongodb::Client;',
        '',
        '#[tokio::main]',
        'async fn main() -> mongodb::error::Result<()> {',
        '    // Replace with your connection string.',
        '    let client = Client::with_uri_str("mongodb://localhost:27017").await?;',
        '    let collection = client.database("shop").collection::<Document>("orders");',
        '',
        '    // The filter has a syntax error.',
        '    let filter = doc! {};',
        '    // The projection has a syntax error.',
        '    let sort = doc! { "c": 1 };',
        '',
        '    let mut cursor = collection.find(filter).sort(sort).limit(2).await?;',
        '    while cursor.advance().await? {',
        '        println!("{}", cursor.deserialize_current()?);',
        '    }',
        '    Ok(())',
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
        'use mongodb::bson::{',
        '    doc,',
        '    oid::ObjectId,',
        '    spec::BinarySubtype,',
        '    Binary,',
        '    Bson,',
        '    DateTime,',
        '    Decimal128,',
        '    Document,',
        '    JavaScriptCodeWithScope,',
        '    Regex,',
        '    Timestamp,',
        '    Uuid,',
        '};',
        'use mongodb::Client;'
      ].join('\n')
    )
    expect(headerOf('{ a: 1 }')).toBe(
      ['use mongodb::bson::{doc, Document};', 'use mongodb::Client;'].join('\n')
    )
  })
})

describe('Rust BSON values', () => {
  it.each([
    [
      'ObjectId',
      '{ _id: ObjectId("5f1d7f3e9b1e8a3d4c2b1a09") }',
      [
        'let filter = doc! {',
        '    "_id": ObjectId::parse_str("5f1d7f3e9b1e8a3d4c2b1a09").unwrap()',
        '};'
      ].join('\n')
    ],
    [
      'Date with milliseconds',
      '{ at: ISODate("2024-01-02T03:04:05.678Z") }',
      [
        'let filter = doc! {',
        '    "at": DateTime::from_millis(1704164645678) /* 2024-01-02T03:04:05.678Z */',
        '};'
      ].join('\n')
    ],
    [
      'Date at midnight',
      '{ at: new Date("2024-02-01") }',
      [
        'let filter = doc! {',
        '    "at": DateTime::from_millis(1706745600000) /* 2024-02-01T00:00:00.000Z */',
        '};'
      ].join('\n')
    ],
    [
      'Date outside years 1-9999',
      '{ at: ISODate("0000-06-01T00:00:00Z") }',
      [
        'let filter = doc! {',
        '    "at": DateTime::from_millis(-62154086400000) /* 0000-06-01T00:00:00.000Z */',
        '};'
      ].join('\n')
    ],
    ['Int32', '{ a: 5, b: NumberInt(-7) }', 'let filter = doc! { "a": 5, "b": -7 };'],
    [
      'Double',
      '{ a: Double(1), b: 1.5, c: 3000000000, d: Double(-0), e: 1e21 }',
      [
        'let filter = doc! {',
        '    "a": 1.0,',
        '    "b": 1.5,',
        '    "c": 3000000000.0,',
        '    "d": -0.0,',
        '    "e": 1e+21',
        '};'
      ].join('\n')
    ],
    [
      'special doubles',
      '{ a: NaN, b: Infinity, c: -Infinity }',
      [
        'let filter = doc! {',
        '    "a": f64::NAN,',
        '    "b": f64::INFINITY,',
        '    "c": f64::NEG_INFINITY',
        '};'
      ].join('\n')
    ],
    [
      'Int64',
      '{ a: NumberLong(5), b: NumberLong("9007199254740993") }',
      'let filter = doc! { "a": 5_i64, "b": 9007199254740993_i64 };'
    ],
    [
      'Int64 minimum',
      '{ a: NumberLong("-9223372036854775808") }',
      'let filter = doc! { "a": -9223372036854775808_i64 };'
    ],
    [
      'Decimal128',
      '{ a: NumberDecimal("1.10") }',
      [
        'let filter = doc! {',
        '    "a": Decimal128::from_bytes([0x6e, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x3c, 0x30]) /* 1.10 */',
        '};'
      ].join('\n')
    ],
    [
      'UUID',
      '{ u: UUID("0123456789abcdef0123456789abcdef") }',
      [
        'let filter = doc! {',
        '    "u": Uuid::parse_str("01234567-89ab-cdef-0123-456789abcdef").unwrap()',
        '};'
      ].join('\n')
    ],
    [
      'Binary',
      '{ b: BinData(5, "AQI="), c: BinData(0, "/w==") }',
      [
        'let filter = doc! {',
        '    "b": Binary { subtype: BinarySubtype::Md5, bytes: vec![0x01, 0x02] },',
        '    "c": Binary { subtype: BinarySubtype::Generic, bytes: vec![0xff] }',
        '};'
      ].join('\n')
    ],
    [
      'empty Binary',
      '{ b: BinData(0, "") }',
      [
        'let filter = doc! {',
        '    "b": Binary { subtype: BinarySubtype::Generic, bytes: vec![] }',
        '};'
      ].join('\n')
    ],
    [
      'Timestamp',
      '{ ts: Timestamp(1, 2) }',
      'let filter = doc! { "ts": Timestamp { time: 1, increment: 2 } };'
    ],
    [
      'Regex (options as sent by the driver)',
      '{ r: /a\\d+/i, g: /x/gm, s: RegExp("y", "s") }',
      [
        'let filter = doc! {',
        '    "r": Regex { pattern: r"a\\d+".to_string(), options: "i".to_string() },',
        '    "g": Regex { pattern: "x".to_string(), options: "ms".to_string() },',
        '    "s": Regex { pattern: "y".to_string(), options: "".to_string() }',
        '};'
      ].join('\n')
    ],
    [
      'Regex needing escapes',
      '{ r: /"a"\\n/ }',
      [
        'let filter = doc! {',
        '    "r": Regex { pattern: r#""a"\\n"#.to_string(), options: "".to_string() }',
        '};'
      ].join('\n')
    ],
    [
      'MinKey/MaxKey',
      '{ a: MinKey(), b: MaxKey() }',
      'let filter = doc! { "a": Bson::MinKey, "b": Bson::MaxKey };'
    ],
    [
      'null and booleans',
      '{ a: null, b: true, c: false, d: undefined }',
      'let filter = doc! { "a": null, "b": true, "c": false, "d": null };'
    ],
    [
      'nested documents and arrays',
      '{ "a.b": { "x-y": [1, "two", { z: [] }], e: {} } }',
      'let filter = doc! { "a.b": { "x-y": [1, "two", { "z": [] }], "e": {} } };'
    ],
    [
      'strings needing escapes',
      "{ s: 'it\\'s \"q\" \\\\ \\n\\t\\u0001??=' }",
      'let filter = doc! { "s": "it\'s \\"q\\" \\\\ \\n\\t\\u{1}??=" };'
    ],
    [
      'Code',
      '{ c: Code("return 1"), w: Code("f()", { a: 1 }) }',
      [
        'let filter = doc! {',
        '    "c": Bson::JavaScriptCode("return 1".to_string()),',
        '    "w": Bson::JavaScriptCodeWithScope(JavaScriptCodeWithScope { code: "f()".to_string(), scope: doc! { "a": 1 } })',
        '};'
      ].join('\n')
    ],
    ['Symbol', '{ s: Symbol("x") }', 'let filter = doc! { "s": Bson::Symbol("x".to_string()) };'],
    [
      'DBRef',
      '{ r: DBRef("users", 5, "app") }',
      'let filter = doc! { "r": { "$ref": "users", "$id": 5, "$db": "app" } };'
    ]
  ])('%s', (_name, filter, expected) => {
    expect(filterOf(filter)).toBe(expected)
  })
})
