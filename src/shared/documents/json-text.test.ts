import {
  Binary,
  BSONRegExp,
  Code,
  Decimal128,
  Double,
  EJSON,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp
} from 'bson'
import { describe, expect, it } from 'vitest'
import { documentToText, textToDocument, type DocumentTextResult } from './json-text'

function canonical(value: unknown): string {
  return EJSON.stringify(value, { relaxed: false })
}

function documentOf(result: DocumentTextResult): Record<string, unknown> {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`)
  return result.document
}

function tagOf(value: unknown): string | undefined {
  return (value as { _bsontype?: string } | null)?._bsontype
}

const full = {
  _id: new ObjectId('6ad1f7c68521dcc8bb4ad981'),
  callId: 'c-20261214-0912-77a1',
  customerId: new Int32(20117),
  big: Long.fromString('9007199254740993'),
  duration: new Double(86),
  ratio: new Double(0.5),
  negZero: new Double(-0),
  nan: new Double(NaN),
  inf: new Double(-Infinity),
  cost: Decimal128.fromString('0.0412'),
  startedAt: new Date('2026-12-14T09:12:44.318Z'),
  recorded: true,
  nothing: null,
  caller: { number: '+39 02 1234', 'dotted.key': 'x' },
  legs: [new Int32(1), { d: new Double(2.5) }, []],
  ts: new Timestamp({ t: 1765704764, i: 3 }),
  bin: new Binary(new Uint8Array([1, 2, 3]), 0),
  uuid: Binary.createFromHexString('00112233445566778899aabbccddeeff', 4),
  re: new BSONRegExp('^a', 'i'),
  min: new MinKey(),
  max: new MaxKey(),
  code: new Code('function () { return 1 }')
}

describe('documentToText', () => {
  it('prints indented shell syntax', () => {
    expect(documentToText({ a: new Int32(1), b: { c: Long.fromInt(2) } })).toBe(
      '{\n  a: 1,\n  b: {\n    c: NumberLong("2")\n  }\n}'
    )
    expect(documentToText({})).toBe('{}')
  })
})

describe('textToDocument', () => {
  it('round-trips a document with every editable type', () => {
    const back = documentOf(textToDocument(documentToText(full), full))
    expect(canonical(back)).toBe(canonical(full))
  })

  it('round-trips without previous too (explicit wrappers keep their types)', () => {
    const back = documentOf(textToDocument(documentToText(full)))
    expect(canonical(back)).toBe(canonical(full))
  })

  it('types new numbers: Int32 when they fit, else Int64, decimals Double', () => {
    const doc = documentOf(
      textToDocument('{ a: 5, b: -2147483648, c: 3000000000, d: 1.5, e: 1e3, f: 1.0, g: -7 }')
    )
    expect(canonical(doc)).toBe(
      canonical({
        a: new Int32(5),
        b: new Int32(-2147483648),
        c: Long.fromString('3000000000'),
        d: new Double(1.5),
        e: new Int32(1000),
        f: new Double(1),
        g: new Int32(-7)
      })
    )
  })

  it('keeps every digit of integers beyond 2^53', () => {
    const doc = documentOf(textToDocument('{ a: 9007199254740993, b: -9223372036854775808 }'))
    expect(tagOf(doc.a)).toBe('Long')
    expect(String(doc.a)).toBe('9007199254740993')
    expect(String(doc.b)).toBe('-9223372036854775808')
  })

  it('makes integers beyond Int64 Doubles', () => {
    const doc = documentOf(textToDocument('{ a: 99999999999999999999 }'))
    expect(tagOf(doc.a)).toBe('Double')
  })

  it('keeps the previous numeric type of a field', () => {
    const previous = {
      i: new Int32(1),
      l: Long.fromInt(1),
      d: new Double(1.5),
      m: Decimal128.fromString('1.5'),
      nested: { l: Long.fromInt(1) },
      arr: [new Double(1)]
    }
    const doc = documentOf(
      textToDocument('{ i: 2, l: 2, d: 2, m: 0.0413, nested: { l: 3 }, arr: [4, 5] }', previous)
    )
    expect(canonical(doc)).toBe(
      canonical({
        i: new Int32(2),
        l: Long.fromInt(2),
        d: new Double(2),
        m: Decimal128.fromString('0.0413'),
        nested: { l: Long.fromInt(3) },
        arr: [new Double(4), new Int32(5)]
      })
    )
  })

  it('falls back to the default rules when the previous type cannot hold the number', () => {
    const previous = { i: new Int32(1), l: Long.fromInt(1) }
    const doc = documentOf(textToDocument('{ i: 1.5, l: 2.5 }', previous))
    expect([tagOf(doc.i), tagOf(doc.l)]).toEqual(['Double', 'Double'])
    const big = documentOf(textToDocument('{ i: 3000000000 }', previous))
    expect(tagOf(big.i)).toBe('Long')
  })

  it('types numbers that are not literals', () => {
    const doc = documentOf(
      textToDocument('{ a: NaN, b: -Infinity, c: NumberInt(5), d: 1 + 1 }', { c: Long.fromInt(1) })
    )
    expect(canonical(doc)).toBe(
      canonical({
        a: new Double(NaN),
        b: new Double(-Infinity),
        c: Long.fromInt(5),
        d: new Int32(2)
      })
    )
  })

  it('keeps explicit wrappers whatever the previous type', () => {
    const doc = documentOf(
      textToDocument('{ a: Double(5), b: NumberLong(5) }', { a: new Int32(1), b: new Int32(1) })
    )
    expect([tagOf(doc.a), tagOf(doc.b)]).toEqual(['Double', 'Long'])
  })

  it('turns regular expressions into BSONRegExp', () => {
    const doc = documentOf(textToDocument('{ r: /a.b/im }'))
    expect(tagOf(doc.r)).toBe('BSONRegExp')
    expect((doc.r as BSONRegExp).options).toBe('im')
  })

  it('accepts quoted and unusual keys, comments and trailing commas', () => {
    const doc = documentOf(textToDocument('{\n  // note\n  "a.b": 1,\n  $c: "x",\n  7: true,\n}'))
    expect(Object.keys(doc).sort()).toEqual(['$c', '7', 'a.b'])
  })

  it('reports syntax errors with line and column', () => {
    const result = textToDocument('{\n  a: 1,\n  b: ]\n}')
    expect(result).toMatchObject({ ok: false, code: 'errors:query.syntax', position: { line: 3 } })
  })

  it('reports invalid helper values', () => {
    expect(textToDocument('{ a: ObjectId("xyz") }')).toMatchObject({
      ok: false,
      code: 'errors:query.invalidValue'
    })
  })

  it('refuses code and non-documents', () => {
    expect(textToDocument('{ a: alert(1) }')).toMatchObject({
      ok: false,
      code: 'errors:query.unsupportedExpression'
    })
    expect(textToDocument('[1, 2]')).toMatchObject({ ok: false, code: 'errors:query.notAnObject' })
  })

  it('refuses duplicate keys with their position', () => {
    expect(textToDocument('{\n  a: 1,\n  a: 2\n}')).toEqual({
      ok: false,
      code: 'documentEditor:json.duplicateKey',
      position: { line: 3, column: 3 },
      values: { key: 'a' }
    })
    expect(textToDocument('{ a: { b: 1, "b": 2 } }')).toMatchObject({
      ok: false,
      values: { key: 'b' }
    })
  })

  it('reads empty text and the add template as an empty document', () => {
    expect(documentOf(textToDocument(''))).toEqual({})
    expect(documentOf(textToDocument('{\n  \n}'))).toEqual({})
  })
})
