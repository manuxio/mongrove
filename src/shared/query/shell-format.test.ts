import {
  Binary,
  BSONRegExp,
  BSONSymbol,
  Code,
  DBRef,
  Decimal128,
  Double,
  EJSON,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID
} from 'bson'
import { describe, expect, it } from 'vitest'
import { fromIpc, toIpc } from '../bson-serialize'
import { parseShellField } from './parse-shell'
import { formatShellKey, formatShellValue, quoteShellString } from './shell-format'

/** Formats, parses back and compares as canonical EJSON (type-exact). */
function expectRoundTrip(value: Record<string, unknown>): void {
  const text = formatShellValue(value)
  const parsed = parseShellField(text, 'filter')
  expect(parsed.ok, text).toBe(true)
  if (parsed.ok) {
    expect(EJSON.serialize(parsed.value, { relaxed: false }), text).toEqual(
      EJSON.serialize(value, { relaxed: false })
    )
  }
}

describe('formatShellValue', () => {
  it('prints scalars', () => {
    expect(formatShellValue(null)).toBe('null')
    expect(formatShellValue(undefined)).toBe('undefined')
    expect(formatShellValue(true)).toBe('true')
    expect(formatShellValue(42)).toBe('42')
    expect(formatShellValue(-1.5)).toBe('-1.5')
    expect(formatShellValue(NaN)).toBe('NaN')
    expect(formatShellValue(-Infinity)).toBe('-Infinity')
    expect(formatShellValue(-0)).toBe('-0')
    expect(formatShellValue(12n)).toBe('NumberLong("12")')
    expect(formatShellValue('a "b"\n\u2028')).toBe('"a \\"b\\"\\n\\u2028"')
  })

  it('prints BSON values in shell syntax', () => {
    expect(formatShellValue(new ObjectId('5f1d7f3e9b1e8a3d4c2b1a09'))).toBe(
      'ObjectId("5f1d7f3e9b1e8a3d4c2b1a09")'
    )
    expect(formatShellValue(new Date('2024-03-01T10:00:00Z'))).toBe(
      'ISODate("2024-03-01T10:00:00.000Z")'
    )
    expect(formatShellValue(new Date(NaN))).toBe('new Date(NaN)')
    expect(formatShellValue(Long.fromString('9007199254740993'))).toBe(
      'NumberLong("9007199254740993")'
    )
    expect(formatShellValue(new Int32(7))).toBe('7')
    expect(formatShellValue(new Double(5))).toBe('Double(5)')
    expect(formatShellValue(new Double(-0))).toBe('Double(-0)')
    expect(formatShellValue(new Double(2.5))).toBe('2.5')
    expect(formatShellValue(new Double(3e9))).toBe('3000000000')
    expect(formatShellValue(new Double(NaN))).toBe('NaN')
    expect(formatShellValue(Decimal128.fromString('12.50'))).toBe('NumberDecimal("12.50")')
    expect(formatShellValue(new UUID('0e1c4b6a-3c9f-4d2e-8f1a-2b3c4d5e6f70'))).toBe(
      'UUID("0e1c4b6a-3c9f-4d2e-8f1a-2b3c4d5e6f70")'
    )
    expect(formatShellValue(new Binary(new Uint8Array([1, 2, 3]), 0))).toBe('BinData(0, "AQID")')
    expect(formatShellValue(new Binary(new Uint8Array([1, 2]), 4))).toBe('BinData(4, "AQI=")')
    expect(formatShellValue(new Timestamp({ t: 10, i: 2 }))).toBe('Timestamp({ t: 10, i: 2 })')
    expect(formatShellValue(new MinKey())).toBe('MinKey()')
    expect(formatShellValue(new MaxKey())).toBe('MaxKey()')
    expect(formatShellValue(new Code('return 1'))).toBe('Code("return 1")')
    expect(formatShellValue(new BSONSymbol('s'))).toBe('Symbol("s")')
    expect(formatShellValue(new DBRef('c', new ObjectId('5f1d7f3e9b1e8a3d4c2b1a09'), 'd'))).toBe(
      'DBRef("c", ObjectId("5f1d7f3e9b1e8a3d4c2b1a09"), "d")'
    )
  })

  it('prints regular expressions', () => {
    expect(formatShellValue(/^a\/b$/i)).toBe('/^a\\/b$/i')
    expect(formatShellValue(new RegExp(''))).toBe('/(?:)/')
    expect(formatShellValue(new BSONRegExp('a/b', 'im'))).toBe('/a\\/b/im')
    expect(formatShellValue(new BSONRegExp('a.b', 's'))).toBe('RegExp("a.b", "s")')
    expect(formatShellValue(new BSONRegExp('a b', 'x'))).toBe('BSONRegExp("a b", "x")')
    expect(formatShellValue(new BSONRegExp('(?<n>a)', ''))).toBe('RegExp("(?<n>a)")')
    expect(formatShellValue(new BSONRegExp('a++', 'i'))).toBe('BSONRegExp("a++", "i")')
  })

  it('prints documents and arrays, compact or indented', () => {
    const doc = { _id: 1, 'a.b': 'x', $gt: [1, { c: null }], 'my key': {}, list: [] }
    expect(formatShellValue(doc)).toBe(
      '{ _id: 1, "a.b": "x", $gt: [1, { c: null }], "my key": {}, list: [] }'
    )
    expect(formatShellValue({ a: 1, b: [1, { c: 2 }] }, 2)).toBe(
      '{\n  a: 1,\n  b: [\n    1,\n    {\n      c: 2\n    }\n  ]\n}'
    )
  })

  it('quotes keys only when needed', () => {
    expect(formatShellKey('name')).toBe('name')
    expect(formatShellKey('$set')).toBe('$set')
    expect(formatShellKey('1st')).toBe('"1st"')
    expect(formatShellKey('')).toBe('""')
    expect(quoteShellString('\u2029')).toBe('"\\u2029"')
  })

  it('round-trips every BSON type through the parser', () => {
    expectRoundTrip({
      oid: new ObjectId(),
      date: new Date('2024-03-01T10:00:00.123Z'),
      long: Long.fromString('-9223372036854775808'),
      int: new Int32(-12),
      double: new Double(5),
      negZero: new Double(-0),
      frac: new Double(0.1),
      big: new Double(1e21),
      dec: Decimal128.fromString('-1.000E+10'),
      uuid: new UUID(),
      bin: new Binary(new Uint8Array([0, 255, 7]), 128),
      ts: new Timestamp({ t: 4294967295, i: 1 }),
      min: new MinKey(),
      max: new MaxKey(),
      // A '/' in a pattern comes back as '\/' (JS regex source), equivalent for the server.
      re: new BSONRegExp('^x.y\\d', 'i'),
      str: 'line\nbreak "quoted" \u2028',
      nested: { arr: [1, 'two', { three: new Int32(3) }], 'dotted.key': true },
      nil: null
    })
  })

  it('round-trips values that crossed IPC as canonical EJSON', () => {
    const original = { n: new Double(1), i: new Int32(1), l: Long.fromNumber(1) }
    const decoded = fromIpc<Record<string, unknown>>(toIpc(original))
    expect(formatShellValue(decoded)).toBe('{ n: Double(1), i: 1, l: NumberLong("1") }')
    expectRoundTrip(decoded)
  })
})
