import { Binary, BSONRegExp, Decimal128, Double, Int32, Long, ObjectId, Timestamp } from 'bson'
import { describe, expect, it } from 'vitest'
import { formatDocuments } from './copy-format'
import { PASTE_ERROR_CODES, parsePastedText, type PasteEntry } from './paste-parser'
import { QUERY_ERROR_CODES } from '../query/error-codes'

/** `_bsontype`: under Node the shell parser may load another copy of `bson`. */
function bsonType(value: unknown): string | undefined {
  return (value as { _bsontype?: string } | null)?._bsontype
}

function documents(entries: PasteEntry[]): Record<string, unknown>[] {
  return entries.map((entry) => {
    if (!entry.document) throw new Error(`unexpected error ${JSON.stringify(entry.error)}`)
    return entry.document
  })
}

describe('parsePastedText: accepted input', () => {
  it('parses a single document', () => {
    const [doc] = documents(parsePastedText('{ "a": 1, "b": "x" }'))
    expect(doc?.a).toEqual(new Int32(1))
    expect(doc?.b).toBe('x')
  })

  it('parses a JSON array of documents', () => {
    const entries = parsePastedText('[{"a": 1}, {"a": 2},\n {"a": 3}]')
    expect(documents(entries).map((d) => (d.a as Int32).value)).toEqual([1, 2, 3])
  })

  it('accepts any mix of spaces, new lines and commas between documents', () => {
    const text = '{a:1} {a:2},{a:3}\n\n,, {a:4}\n{a:5}'
    expect(documents(parsePastedText(text))).toHaveLength(5)
  })

  it('parses JSON Lines (mongoexport output)', () => {
    const text = [
      '{"_id":{"$oid":"6ad1f7c68521dcc8bb4ad981"},"n":{"$numberLong":"5"}}',
      '{"_id":{"$oid":"6ad1f7a2c3e10b94a7e3c710"},"d":{"$date":"2026-12-14T09:12:44Z"}}'
    ].join('\n')
    const [first, second] = documents(parsePastedText(text))
    expect(first?._id).toBeInstanceOf(ObjectId)
    expect(first?.n).toBeInstanceOf(Long)
    expect(second?.d).toBeInstanceOf(Date)
  })

  it('parses shell syntax with helpers, regex, comments, single quotes and trailing commas', () => {
    const text = `// exported
{
  _id: ObjectId("6ad1f7c68521dcc8bb4ad981"),
  name: 'Ada', // a comment
  at: ISODate("2026-12-14T09:12:44Z"),
  now: new Date("2026-01-01"),
  n: NumberLong(20117),
  i: NumberInt(5),
  dec: NumberDecimal("0.0204"),
  u: UUID("0123456789abcdef0123456789abcdef"),
  bin: BinData(0, "AQID"),
  ts: Timestamp(1, 2),
  re: /ab+c/i,
  list: [1, 2,],
}`
    const [doc] = documents(parsePastedText(text))
    expect(bsonType(doc?._id)).toBe('ObjectId')
    expect(doc?.name).toBe('Ada')
    expect(doc?.at).toBeInstanceOf(Date)
    expect(doc?.now).toBeInstanceOf(Date)
    expect(doc?.n).toEqual(Long.fromNumber(20117))
    expect(doc?.i).toEqual(new Int32(5))
    expect(doc?.dec).toEqual(Decimal128.fromString('0.0204'))
    expect(bsonType(doc?.u)).toBe('Binary')
    expect((doc?.u as Binary).sub_type).toBe(4)
    expect(bsonType(doc?.bin)).toBe('Binary')
    expect(bsonType(doc?.ts)).toBe('Timestamp')
    expect(doc?.re).toEqual(new BSONRegExp('ab+c', 'i'))
    expect(doc?.list).toEqual([new Int32(1), new Int32(2)])
  })

  it('parses canonical and relaxed Extended JSON', () => {
    const text = `{"a": {"$numberInt": "1"}, "b": {"$numberDouble": "1.5"}, "c": {"$numberDecimal": "2.5"},
      "t": {"$timestamp": {"t": 1, "i": 2}}, "d": {"$date": {"$numberLong": "0"}}}`
    const [doc] = documents(parsePastedText(text))
    expect(doc?.a).toEqual(new Int32(1))
    expect(doc?.b).toEqual(new Double(1.5))
    expect(doc?.c).toEqual(Decimal128.fromString('2.5'))
    expect(doc?.t).toEqual(new Timestamp({ t: 1, i: 2 }))
    expect((doc?.d as Date).getTime()).toBe(0)
  })

  it('parses Extended JSON wrappers inside shell syntax', () => {
    const [doc] = documents(
      parsePastedText('{ callId: "x", startedAt: { "$date": "2026-12-14T08:58:31Z" } }')
    )
    expect(doc?.startedAt).toBeInstanceOf(Date)
  })

  it('handles brackets, braces and separators inside strings, regexes and comments', () => {
    const text = `{ a: "} {", b: '[,]', c: /[}{]/, /* { */ d: "\\"}" }, { e: "//not a comment" }`
    const [first, second] = documents(parsePastedText(text))
    expect(first?.a).toBe('} {')
    expect(first?.b).toBe('[,]')
    expect(first?.d).toBe('"}')
    expect(second?.e).toBe('//not a comment')
  })

  it('handles nested arrays and documents', () => {
    const [doc] = documents(parsePastedText('{ a: [[1, [2]], { b: [{ c: 3 }] }] }'))
    expect(doc?.a).toEqual([[new Int32(1), [new Int32(2)]], { b: [{ c: new Int32(3) }] }])
  })

  it('reads back what Mongrove copies, in every format, with its types', () => {
    const original = [
      {
        _id: new ObjectId('6ad1f7c68521dcc8bb4ad981'),
        i: new Int32(1),
        l: Long.fromString('9007199254740993'),
        d: new Double(2),
        dec: Decimal128.fromString('1.10'),
        at: new Date(0)
      }
    ]
    for (const format of ['shell', 'canonical'] as const) {
      const parsed = documents(parsePastedText(formatDocuments([...original, ...original], format)))
      expect(parsed).toHaveLength(2)
      expect(parsed[0]).toEqual(original[0])
    }
  })
})

describe('parsePastedText: numeric types', () => {
  it('keeps the text: Int32 when it fits, otherwise Int64, decimals Double', () => {
    const [doc] = documents(
      parsePastedText('{ a: 1, b: 3000000000, c: 1.5, d: 9007199254740993, e: -7 }')
    )
    expect(doc?.a).toEqual(new Int32(1))
    expect(doc?.b).toEqual(Long.fromString('3000000000'))
    expect(doc?.c).toEqual(new Double(1.5))
    expect(doc?.d).toEqual(Long.fromString('9007199254740993'))
    expect(doc?.e).toEqual(new Int32(-7))
  })

  it('same rules on the JSON fast path, beyond 2^53 too', () => {
    const [doc] = documents(parsePastedText('{"a": 1, "b": 9007199254740993, "c": 2.0}'))
    expect(doc?.a).toEqual(new Int32(1))
    expect(doc?.b).toEqual(Long.fromString('9007199254740993'))
    expect(doc?.c).toEqual(new Double(2))
  })

  it('converts integers to Int64', () => {
    const [doc] = documents(
      parsePastedText('{ a: 1, b: [2], c: 1.5, d: NumberInt(3) }', { numeric: 'int64' })
    )
    expect(doc?.a).toEqual(Long.fromNumber(1))
    expect(doc?.b).toEqual([Long.fromNumber(2)])
    expect(doc?.c).toEqual(new Double(1.5))
    // explicit helpers are respected
    expect(doc?.d).toEqual(new Int32(3))
    const [json] = documents(parsePastedText('{"a": 1}', { numeric: 'int64' }))
    expect(json?.a).toEqual(Long.fromNumber(1))
  })

  it('converts integers to Int32; a value that does not fit is an error', () => {
    const [doc] = documents(parsePastedText('{ a: 1, n: NumberLong(2) }', { numeric: 'int32' }))
    expect(doc?.a).toEqual(new Int32(1))
    expect(doc?.n).toEqual(Long.fromNumber(2))
    const [bad] = parsePastedText('{ a: 1,\n  b: 3000000000 }', { numeric: 'int32' })
    expect(bad?.error).toEqual({
      code: PASTE_ERROR_CODES.int32Overflow,
      values: { value: '3000000000' },
      position: { line: 2, column: 6 }
    })
    const [badJson] = parsePastedText('{"b": 3000000000}', { numeric: 'int32' })
    expect(badJson?.error?.code).toBe(PASTE_ERROR_CODES.int32Overflow)
  })
})

describe('parsePastedText: errors', () => {
  it('reports a document not closed before the next one, at the end of the last value', () => {
    const text = [
      '{ callId: "a" }',
      '{ callId: "c-20261214-0844-c3d1", duration: 255',
      '{ callId: "b" }'
    ].join('\n')
    const entries = parsePastedText(text)
    expect(entries).toHaveLength(3)
    expect(entries[0]?.document).toBeDefined()
    expect(entries[1]?.error).toEqual({
      code: PASTE_ERROR_CODES.unclosedBeforeNext,
      position: { line: 2, column: 48 }
    })
    expect(entries[1]?.line).toBe(2)
    expect(entries[2]?.document?.callId).toBe('b')
  })

  it('reports a document not closed at the end of the text', () => {
    const [entry] = parsePastedText('\n{ a: 1')
    expect(entry?.error).toEqual({
      code: PASTE_ERROR_CODES.unclosedAtEnd,
      position: { line: 2, column: 7 }
    })
  })

  it('reports syntax errors with line and column in the whole text', () => {
    const entries = parsePastedText('{ a: 1 }\n{\n  b: 2,\n  c: @ }')
    expect(entries[0]?.document).toBeDefined()
    expect(entries[1]?.error?.code).toBe(QUERY_ERROR_CODES.syntax)
    expect(entries[1]?.error?.position).toEqual({ line: 4, column: 6 })
  })

  it('reports invalid helper values and unsupported code without running it', () => {
    const [bad, code] = parsePastedText('{ _id: ObjectId("xyz") }\n{ a: process.exit(1) }')
    expect(bad?.error?.code).toBe(QUERY_ERROR_CODES.invalidValue)
    expect(bad?.error?.position.line).toBe(1)
    expect(code?.error?.code).toBe(QUERY_ERROR_CODES.unsupportedExpression)
    expect(code?.error?.position).toEqual({ line: 2, column: 6 })
  })

  it('reports stray text', () => {
    const entries = parsePastedText('hello world\n{ a: 1 }')
    expect(entries[0]?.error).toEqual({
      code: PASTE_ERROR_CODES.unexpected,
      values: { text: 'hello world' },
      position: { line: 1, column: 1 }
    })
    expect(entries[1]?.document).toBeDefined()
  })

  it('reports duplicate keys', () => {
    const [shell] = parsePastedText('{ a: 1, a: 2 }')
    expect(shell?.error?.code).toBe(PASTE_ERROR_CODES.duplicateKey)
    expect(shell?.error?.values).toEqual({ key: 'a' })
    const [json] = parsePastedText('{"a": 1, "a": 2}')
    expect(json?.error?.code).toBe(PASTE_ERROR_CODES.duplicateKey)
  })

  it('reports malformed Extended JSON', () => {
    const [entry] = parsePastedText('{"_id": {"$oid": "nope"}}')
    expect(entry?.error?.code).toBe(PASTE_ERROR_CODES.invalidEjson)
  })

  it('returns nothing for empty text', () => {
    expect(parsePastedText('  \n ')).toEqual([])
  })
})

describe('parsePastedText: large input', () => {
  it('parses 100,000 JSON Lines documents', () => {
    const lines: string[] = []
    for (let i = 0; i < 100_000; i++) {
      lines.push(`{"_id":{"$oid":"${i.toString(16).padStart(24, '0')}"},"n":${i},"s":"row ${i}"}`)
    }
    const started = Date.now()
    const entries = parsePastedText(lines.join('\n'))
    expect(entries).toHaveLength(100_000)
    expect(entries.every((entry) => entry.document !== undefined)).toBe(true)
    expect(entries[99_999]?.document?.n).toEqual(new Int32(99_999))
    expect(Date.now() - started).toBeLessThan(20_000)
  }, 30_000)
})
