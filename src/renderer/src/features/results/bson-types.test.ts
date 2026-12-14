import {
  Binary,
  BSONRegExp,
  BSONSymbol,
  Code,
  DBRef,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID
} from 'bson'
import { describe, expect, it } from 'vitest'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import {
  BSON_TYPE_NAMES,
  bsonTypeOf,
  childCount,
  compactValue,
  displayValue,
  isPlainObject,
  toneOf
} from './bson-types'

const OID = '6ad1f7c68521dcc8bb4ad981'

describe('bsonTypeOf', () => {
  it.each([
    [new ObjectId(OID), 'objectId'],
    ['text', 'string'],
    [new Int32(5), 'int32'],
    [Long.fromNumber(5), 'int64'],
    [new Double(5), 'double'],
    [Decimal128.fromString('0.0412'), 'decimal128'],
    [new Date(0), 'date'],
    [true, 'boolean'],
    [null, 'null'],
    [undefined, 'undefined'],
    [new Binary(new Uint8Array([1, 2, 3]), 0), 'binary'],
    [new UUID(), 'uuid'],
    [new Timestamp({ t: 1, i: 2 }), 'timestamp'],
    [new BSONRegExp('a+', 'i'), 'regex'],
    [/a+/i, 'regex'],
    [new MinKey(), 'minKey'],
    [new MaxKey(), 'maxKey'],
    [new Code('x'), 'code'],
    [new BSONSymbol('s'), 'symbol'],
    [new DBRef('c', new ObjectId(OID)), 'dbRef'],
    [{ a: 1 }, 'object'],
    [[1, 2], 'array'],
    [42, 'int32'],
    [4.5, 'double'],
    [2 ** 40, 'double'],
    [10n, 'int64']
  ] as const)('%o is %s', (value, type) => {
    expect(bsonTypeOf(value)).toBe(type)
  })

  it('keeps every type through the IPC round trip', () => {
    const document = fromIpc<Record<string, unknown>>(
      toIpc({
        id: new ObjectId(OID),
        int: new Int32(10482),
        long: Long.fromString('9007199254740993'),
        double: new Double(184),
        dec: Decimal128.fromString('0.0412'),
        date: new Date('2026-12-14T09:12:44.318Z'),
        uuid: new UUID('0f9a3b4c-1d2e-4f50-8a6b-7c8d9e0f1a2b'),
        regex: /x/i
      })
    )
    expect(
      Object.fromEntries(Object.entries(document).map(([k, v]) => [k, bsonTypeOf(v)]))
    ).toEqual({
      id: 'objectId',
      int: 'int32',
      long: 'int64',
      double: 'double',
      dec: 'decimal128',
      date: 'date',
      uuid: 'uuid',
      regex: 'regex'
    })
  })

  it('has an untranslated name for every type', () => {
    expect(BSON_TYPE_NAMES.objectId).toBe('ObjectId')
    expect(BSON_TYPE_NAMES.int64).toBe('Int64')
    expect(BSON_TYPE_NAMES.document).toBe('Document')
  })
})

describe('displayValue (tree, shell syntax)', () => {
  it('formats values as in mockup 01, without localisation', () => {
    expect(displayValue(new ObjectId(OID))).toBe(`ObjectId("${OID}")`)
    expect(displayValue('c-1')).toBe('"c-1"')
    expect(displayValue(new Int32(10482))).toBe('10482')
    expect(displayValue(new Double(1234567.5))).toBe('1234567.5')
    expect(displayValue(new Double(-0))).toBe('-0')
    expect(displayValue(Long.fromString('9007199254740993'))).toBe('NumberLong("9007199254740993")')
    expect(displayValue(Decimal128.fromString('0.0412'))).toBe('NumberDecimal("0.0412")')
    expect(displayValue(new Date('2026-12-14T09:12:44.318Z'))).toBe('2026-12-14T09:12:44.318Z')
    expect(displayValue(true)).toBe('true')
    expect(displayValue(null)).toBe('null')
    expect(displayValue(new UUID('0f9a3b4c-1d2e-4f50-8a6b-7c8d9e0f1a2b'))).toBe(
      'UUID("0f9a3b4c-1d2e-4f50-8a6b-7c8d9e0f1a2b")'
    )
    expect(displayValue(new Binary(new Uint8Array([97, 98, 99]), 0))).toBe('BinData(0, "YWJj")')
    expect(displayValue(new Timestamp({ t: 5, i: 1 }))).toBe('Timestamp({ t: 5, i: 1 })')
    expect(displayValue(new BSONRegExp('a+', 'i'))).toBe('/a+/i')
    expect(displayValue(new MinKey())).toBe('MinKey()')
  })

  it('escapes strings and clips very long ones', () => {
    expect(displayValue('a "b"\n')).toBe('"a \\"b\\"\\n"')
    expect(displayValue('x'.repeat(5000)).length).toBeLessThan(1100)
  })

  it('returns an empty string for containers', () => {
    expect(displayValue({ a: 1 })).toBe('')
    expect(displayValue([1])).toBe('')
  })
})

describe('compactValue (table)', () => {
  it('drops quotes and wrappers but keeps exact values', () => {
    expect(compactValue(new ObjectId(OID))).toBe(OID)
    expect(compactValue('inbound')).toBe('inbound')
    expect(compactValue(Long.fromString('12345678901234'))).toBe('12345678901234')
    expect(compactValue(Decimal128.fromString('0.0412'))).toBe('0.0412')
    expect(compactValue(new Date('2026-12-14T09:12:44.318Z'))).toBe('2026-12-14T09:12:44.318Z')
  })
})

describe('helpers', () => {
  it('isPlainObject only accepts sub-documents', () => {
    expect(isPlainObject({})).toBe(true)
    expect(isPlainObject(Object.create(null))).toBe(true)
    expect(isPlainObject([])).toBe(false)
    expect(isPlainObject(new Date())).toBe(false)
    expect(isPlainObject(new ObjectId())).toBe(false)
  })

  it('childCount counts fields and elements', () => {
    expect(childCount({ a: 1, b: 2 })).toBe(2)
    expect(childCount([1, 2, 3])).toBe(3)
    expect(childCount('abc')).toBe(0)
  })

  it('toneOf groups types by colour', () => {
    expect(toneOf('objectId')).toBe('objectId')
    expect(toneOf('decimal128')).toBe('number')
    expect(toneOf('int64')).toBe('number')
    expect(toneOf('date')).toBe('date')
    expect(toneOf('array')).toBe('container')
  })
})
