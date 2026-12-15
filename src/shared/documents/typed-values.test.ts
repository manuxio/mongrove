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
  Timestamp
} from 'bson'
import { describe, expect, it } from 'vitest'
import {
  MORE_TYPES,
  PRIMARY_TYPES,
  convertValue,
  defaultValueFor,
  editableTypeOf,
  formatEditableValue,
  isContainer,
  parseEditableValue,
  parseIsoDate,
  typeMenuLabel,
  type EditableType,
  type TypedValueResult
} from './typed-values'

function valueOf(result: TypedValueResult): unknown {
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`)
  return result.value
}

function canonical(value: unknown): string {
  return EJSON.stringify({ v: value }, { relaxed: false })
}

const ALL_TYPES: EditableType[] = [...PRIMARY_TYPES, ...MORE_TYPES]

describe('type lists and labels', () => {
  it('lists the menu types in mockup order', () => {
    expect(PRIMARY_TYPES).toEqual([
      'string',
      'int32',
      'int64',
      'double',
      'decimal128',
      'boolean',
      'date',
      'objectId',
      'null',
      'object',
      'array'
    ])
    expect(MORE_TYPES).toEqual(['timestamp', 'binary', 'uuid', 'regex', 'minKey', 'maxKey', 'code'])
  })

  it('labels every type', () => {
    expect(typeMenuLabel('int64')).toBe('Int64 (Long)')
    expect(typeMenuLabel('code')).toBe('JavaScript')
    expect(typeMenuLabel('objectId')).toBe('ObjectId')
    for (const type of ALL_TYPES) expect(typeMenuLabel(type)).not.toBe('')
  })

  it('knows the containers', () => {
    expect(ALL_TYPES.filter(isContainer)).toEqual(['object', 'array'])
  })
})

describe('editableTypeOf', () => {
  const oid = new ObjectId('6ad1f7c68521dcc8bb4ad981')
  it.each<[string, unknown, EditableType | null]>([
    ['string', 'x', 'string'],
    ['Int32', new Int32(5), 'int32'],
    ['Long', Long.fromNumber(5), 'int64'],
    ['Double', new Double(5), 'double'],
    ['Decimal128', Decimal128.fromString('1.5'), 'decimal128'],
    ['boolean', true, 'boolean'],
    ['Date', new Date(0), 'date'],
    ['ObjectId', oid, 'objectId'],
    ['null', null, 'null'],
    ['object', { a: 1 }, 'object'],
    ['array', [1], 'array'],
    ['Timestamp', new Timestamp({ t: 1, i: 2 }), 'timestamp'],
    ['Binary', new Binary(new Uint8Array([1, 2]), 0), 'binary'],
    ['UUID', new Binary(new Uint8Array(16), 4), 'uuid'],
    ['subtype 4 not 16 bytes', new Binary(new Uint8Array(3), 4), 'binary'],
    ['BSONRegExp', new BSONRegExp('a', 'i'), 'regex'],
    ['RegExp', /a/i, 'regex'],
    ['MinKey', new MinKey(), 'minKey'],
    ['MaxKey', new MaxKey(), 'maxKey'],
    ['Code', new Code('x'), 'code'],
    ['Code with scope', new Code('x', { a: 1 }), null],
    ['Symbol', new BSONSymbol('s'), null],
    ['DBRef', new DBRef('c', oid), null],
    ['undefined', undefined, null],
    ['plain integer', 5, 'int32'],
    ['plain decimal', 1.5, 'double'],
    ['bigint', 5n, 'int64']
  ])('%s', (_name, value, type) => {
    expect(editableTypeOf(value)).toBe(type)
  })

  it('recognises values by tag, not by class', () => {
    expect(editableTypeOf({ _bsontype: 'Long', toString: () => '5' })).toBe('int64')
  })
})

describe('formatEditableValue', () => {
  it.each<[string, unknown, EditableType, string]>([
    ['string', 'c-1', 'string', 'c-1'],
    ['Int32', new Int32(20117), 'int32', '20117'],
    ['Long beyond 2^53', Long.fromString('9007199254740993'), 'int64', '9007199254740993'],
    ['Long min', Long.fromString('-9223372036854775808'), 'int64', '-9223372036854775808'],
    ['Double', new Double(0.5), 'double', '0.5'],
    ['Double -0', new Double(-0), 'double', '-0'],
    ['Double NaN', new Double(NaN), 'double', 'NaN'],
    ['Double -Infinity', new Double(-Infinity), 'double', '-Infinity'],
    ['Double integral', new Double(5), 'double', '5'],
    ['Decimal128 keeps digits', Decimal128.fromString('0.0410'), 'decimal128', '0.0410'],
    ['boolean', true, 'boolean', 'true'],
    ['Date', new Date('2026-12-14T09:12:44.318Z'), 'date', '2026-12-14T09:12:44.318Z'],
    ['ObjectId', new ObjectId('6ad1f7c68521dcc8bb4ad981'), 'objectId', '6ad1f7c68521dcc8bb4ad981'],
    [
      'UUID',
      Binary.createFromHexString('00112233445566778899aabbccddeeff', 4),
      'uuid',
      '00112233-4455-6677-8899-aabbccddeeff'
    ],
    ['Binary subtype 0', new Binary(new Uint8Array([1, 2, 3]), 0), 'binary', 'AQID'],
    ['Binary subtype 128', new Binary(new Uint8Array([1, 2, 3]), 128), 'binary', '128:AQID'],
    ['Timestamp', new Timestamp({ t: 1765704764, i: 3 }), 'timestamp', '1765704764, 3'],
    ['BSONRegExp', new BSONRegExp('^a.c$', 'im'), 'regex', '/^a.c$/im'],
    ['RegExp', /x/g, 'regex', '/x/g'],
    ['Code', new Code('function () {}'), 'code', 'function () {}'],
    ['null', null, 'null', ''],
    ['MinKey', new MinKey(), 'minKey', ''],
    ['object', { a: 1 }, 'object', '']
  ])('%s', (_name, value, type, text) => {
    expect(formatEditableValue(value, type)).toBe(text)
  })
})

describe('parseEditableValue', () => {
  describe('int32', () => {
    it('parses whole numbers in range', () => {
      const value = valueOf(parseEditableValue(' 20117 ', 'int32'))
      expect(canonical(value)).toBe(canonical(new Int32(20117)))
      expect(canonical(valueOf(parseEditableValue('2147483647', 'int32')))).toBe(
        canonical(new Int32(2147483647))
      )
      expect(canonical(valueOf(parseEditableValue('-2147483648', 'int32')))).toBe(
        canonical(new Int32(-2147483648))
      )
    })
    it.each(['2147483648', '-2147483649', '1.5', '1e3', '', 'abc', '0x10'])(
      'refuses %j',
      (text) => {
        expect(parseEditableValue(text, 'int32')).toEqual({
          ok: false,
          code: 'documentEditor:invalid.int32'
        })
      }
    )
  })

  describe('int64', () => {
    it('keeps every digit beyond 2^53', () => {
      const value = valueOf(parseEditableValue('9007199254740993', 'int64'))
      expect((value as { _bsontype: string })._bsontype).toBe('Long')
      expect(String(value)).toBe('9007199254740993')
    })
    it('accepts the Int64 bounds', () => {
      expect(String(valueOf(parseEditableValue('9223372036854775807', 'int64')))).toBe(
        '9223372036854775807'
      )
      expect(String(valueOf(parseEditableValue('-9223372036854775808', 'int64')))).toBe(
        '-9223372036854775808'
      )
    })
    it.each(['9223372036854775808', '-9223372036854775809', '1.0', 'x'])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'int64').ok).toBe(false)
    })
  })

  describe('double', () => {
    it.each<[string, number]>([
      ['1.5', 1.5],
      ['-0', -0],
      ['5', 5],
      ['.5', 0.5],
      ['1e-3', 0.001],
      ['1E+21', 1e21],
      ['NaN', NaN],
      ['Infinity', Infinity],
      ['+Infinity', Infinity],
      ['-Infinity', -Infinity]
    ])('parses %j', (text, n) => {
      const value = valueOf(parseEditableValue(text, 'double')) as Double
      expect(value._bsontype).toBe('Double')
      expect(Object.is(value.value, n)).toBe(true)
    })
    it.each(['1e400', 'abc', '', '1.2.3', 'infinity'])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'double').ok).toBe(false)
    })
  })

  describe('decimal128', () => {
    it('keeps the exact digits', () => {
      expect(String(valueOf(parseEditableValue('0.0410', 'decimal128')))).toBe('0.0410')
      expect(
        String(valueOf(parseEditableValue('1234567890123456789012345678901234', 'decimal128')))
      ).toBe('1234567890123456789012345678901234')
      expect(String(valueOf(parseEditableValue('-0', 'decimal128')))).toBe('-0')
    })
    it('refuses more than 34 significant digits and bad text', () => {
      expect(parseEditableValue('1.2345678901234567890123456789012345678', 'decimal128').ok).toBe(
        false
      )
      expect(parseEditableValue('abc', 'decimal128').ok).toBe(false)
      expect(parseEditableValue('', 'decimal128').ok).toBe(false)
    })
  })

  it('parses booleans', () => {
    expect(valueOf(parseEditableValue('true', 'boolean'))).toBe(true)
    expect(valueOf(parseEditableValue(' FALSE ', 'boolean'))).toBe(false)
    expect(parseEditableValue('yes', 'boolean')).toEqual({
      ok: false,
      code: 'documentEditor:invalid.boolean'
    })
  })

  describe('date', () => {
    it.each<[string, string]>([
      ['2026-12-14T09:12:44.318Z', '2026-12-14T09:12:44.318Z'],
      ['2026-12-14T09:12:44Z', '2026-12-14T09:12:44.000Z'],
      ['2026-12-14T09:12Z', '2026-12-14T09:12:00.000Z'],
      ['2026-12-14', '2026-12-14T00:00:00.000Z'],
      ['2026-12-14T09:12:44.318', '2026-12-14T09:12:44.318Z'],
      ['2026-12-14T09:12:44.318123Z', '2026-12-14T09:12:44.318Z'],
      ['2026-12-14T09:12:44.3Z', '2026-12-14T09:12:44.300Z'],
      ['2026-12-14T10:12:44+01:00', '2026-12-14T09:12:44.000Z'],
      ['2026-12-14T10:12:44+0100', '2026-12-14T09:12:44.000Z'],
      ['2026-12-14T04:12:44-05', '2026-12-14T09:12:44.000Z'],
      ['2026-12-14 09:12:44z', '2026-12-14T09:12:44.000Z'],
      ['2024-02-29T00:00:00Z', '2024-02-29T00:00:00.000Z'],
      ['0001-01-01T00:00:00Z', '0001-01-01T00:00:00.000Z']
    ])('parses %j', (text, iso) => {
      expect((valueOf(parseEditableValue(text, 'date')) as Date).toISOString()).toBe(iso)
    })
    it.each([
      '2026-02-30',
      '2025-02-29',
      '2026-13-01',
      '2026-12-14T24:00:00Z',
      '2026-12-14T09:60:00Z',
      '2026-12-14T09:12:44+25:00',
      '14/12/2026',
      'yesterday',
      ''
    ])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'date')).toEqual({
        ok: false,
        code: 'documentEditor:invalid.date'
      })
    })
    it('exposes the ISO parser', () => {
      expect(parseIsoDate('nope')).toBeNull()
    })
  })

  describe('objectId', () => {
    it('parses 24 hex characters, any case', () => {
      const value = valueOf(parseEditableValue('6AD1F7C68521DCC8BB4AD981', 'objectId')) as ObjectId
      expect(value.toHexString()).toBe('6ad1f7c68521dcc8bb4ad981')
    })
    it.each(['6ad1f7c68521dcc8bb4ad98', '6ad1f7c68521dcc8bb4ad9811', 'zad1f7c68521dcc8bb4ad981'])(
      'refuses %j',
      (text) => {
        expect(parseEditableValue(text, 'objectId').ok).toBe(false)
      }
    )
  })

  describe('uuid', () => {
    it.each([
      '00112233-4455-6677-8899-aabbccddeeff',
      '00112233445566778899AABBCCDDEEFF',
      '{00112233-4455-6677-8899-aabbccddeeff}'
    ])('parses %j', (text) => {
      const value = valueOf(parseEditableValue(text, 'uuid')) as Binary
      expect(value.sub_type).toBe(4)
      expect(value.toString('hex')).toBe('00112233445566778899aabbccddeeff')
    })
    it.each(['0011', '00112233-4455-6677-8899-aabbccddeefg', ''])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'uuid').ok).toBe(false)
    })
  })

  describe('binary', () => {
    it('parses base64 with an optional subtype', () => {
      const plain = valueOf(parseEditableValue('AQID', 'binary')) as Binary
      expect(plain.sub_type).toBe(0)
      expect(plain.toString('hex')).toBe('010203')
      const typed = valueOf(parseEditableValue('128:AQID', 'binary')) as Binary
      expect(typed.sub_type).toBe(128)
      const hex = valueOf(parseEditableValue('0x80 : AQID', 'binary')) as Binary
      expect(hex.sub_type).toBe(128)
      const empty = valueOf(parseEditableValue('', 'binary')) as Binary
      expect(empty.length()).toBe(0)
    })
    it('round-trips through the text', () => {
      const original = new Binary(new Uint8Array([255, 0, 7, 9]), 5)
      const text = formatEditableValue(original, 'binary')
      const back = valueOf(parseEditableValue(text, 'binary'))
      expect(canonical(back)).toBe(canonical(original))
    })
    it.each(['256:AQID', 'AQ*D', 'A', '4:AQID'])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'binary').ok).toBe(false)
    })
  })

  describe('timestamp', () => {
    it.each([
      '1765704764, 3',
      '1765704764:3',
      't: 1765704764, i: 3',
      'Timestamp({ t: 1765704764, i: 3 })'
    ])('parses %j', (text) => {
      const value = valueOf(parseEditableValue(text, 'timestamp')) as Timestamp
      expect([value.t, value.i]).toEqual([1765704764, 3])
    })
    it('accepts the uint32 maximum', () => {
      const value = valueOf(parseEditableValue('4294967295, 4294967295', 'timestamp')) as Timestamp
      expect([value.t, value.i]).toEqual([4294967295, 4294967295])
    })
    it.each(['4294967296, 0', '1', '-1, 2', 'a, b'])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'timestamp').ok).toBe(false)
    })
  })

  describe('regex', () => {
    it('parses /pattern/flags with sorted BSON options', () => {
      const value = valueOf(parseEditableValue('/^a\\/b$/mi', 'regex')) as BSONRegExp
      expect(value._bsontype).toBe('BSONRegExp')
      expect(value.pattern).toBe('^a\\/b$')
      expect(value.options).toBe('im')
      const empty = valueOf(parseEditableValue('//', 'regex')) as BSONRegExp
      expect([empty.pattern, empty.options]).toEqual(['', ''])
    })
    it.each(['abc', '/a/g', '/a/ii', '/a'])('refuses %j', (text) => {
      expect(parseEditableValue(text, 'regex').ok).toBe(false)
    })
  })

  it('parses the types without a value', () => {
    expect(valueOf(parseEditableValue('anything', 'null'))).toBeNull()
    expect((valueOf(parseEditableValue('', 'minKey')) as MinKey)._bsontype).toBe('MinKey')
    expect((valueOf(parseEditableValue('', 'maxKey')) as MaxKey)._bsontype).toBe('MaxKey')
  })

  it('keeps strings and code as typed', () => {
    expect(valueOf(parseEditableValue('  spaced  ', 'string'))).toBe('  spaced  ')
    expect((valueOf(parseEditableValue('return 1', 'code')) as Code).code).toBe('return 1')
  })

  it('refuses containers', () => {
    expect(parseEditableValue('{}', 'object').ok).toBe(false)
    expect(parseEditableValue('[]', 'array').ok).toBe(false)
  })

  it('round-trips every scalar type through format and parse', () => {
    const samples: [EditableType, unknown][] = [
      ['string', 'x'],
      ['int32', new Int32(-7)],
      ['int64', Long.fromString('-9007199254740995')],
      ['double', new Double(-0)],
      ['double', new Double(1.0000000000000002)],
      ['decimal128', Decimal128.fromString('1.10')],
      ['boolean', false],
      ['date', new Date('1969-07-20T20:17:40.123Z')],
      ['objectId', new ObjectId()],
      ['uuid', defaultValueFor('uuid')],
      ['binary', new Binary(new Uint8Array([1]), 2)],
      ['timestamp', new Timestamp({ t: 5, i: 6 })],
      ['regex', new BSONRegExp('a+b', 'imsux')],
      ['code', new Code('x()')],
      ['null', null],
      ['minKey', new MinKey()],
      ['maxKey', new MaxKey()]
    ]
    for (const [type, value] of samples) {
      const back = valueOf(parseEditableValue(formatEditableValue(value, type), type))
      expect(canonical(back), type).toBe(canonical(value))
    }
  })
})

describe('convertValue', () => {
  it('returns the same value for the same type', () => {
    const value = new Int32(5)
    expect(valueOf(convertValue(value, 'int32'))).toBe(value)
  })

  it('converts a numeric string to Int64', () => {
    const value = valueOf(convertValue('20117', 'int64'))
    expect(canonical(value)).toBe(canonical(Long.fromNumber(20117)))
  })

  it('converts between number types when exact', () => {
    expect(canonical(valueOf(convertValue(new Int32(5), 'double')))).toBe(canonical(new Double(5)))
    expect(canonical(valueOf(convertValue(new Int32(5), 'int64')))).toBe(canonical(Long.fromInt(5)))
    expect(canonical(valueOf(convertValue(new Double(5), 'int32')))).toBe(canonical(new Int32(5)))
    expect(canonical(valueOf(convertValue(Long.fromInt(7), 'decimal128')))).toBe(
      canonical(Decimal128.fromString('7'))
    )
    expect(canonical(valueOf(convertValue(Decimal128.fromString('0.5'), 'double')))).toBe(
      canonical(new Double(0.5))
    )
  })

  it('refuses lossy number conversions', () => {
    expect(convertValue(new Double(1.5), 'int32')).toEqual({
      ok: false,
      code: 'documentEditor:invalid.int32'
    })
    expect(convertValue(Long.fromString('3000000000'), 'int32').ok).toBe(false)
    expect(convertValue('abc', 'int64').ok).toBe(false)
  })

  it('converts anything scalar to a string', () => {
    expect(valueOf(convertValue(new Date('2026-12-14T09:12:44.318Z'), 'string'))).toBe(
      '2026-12-14T09:12:44.318Z'
    )
    expect(valueOf(convertValue(new ObjectId('6ad1f7c68521dcc8bb4ad981'), 'string'))).toBe(
      '6ad1f7c68521dcc8bb4ad981'
    )
    expect(valueOf(convertValue(Long.fromString('9007199254740993'), 'string'))).toBe(
      '9007199254740993'
    )
    expect(valueOf(convertValue(true, 'string'))).toBe('true')
    expect(valueOf(convertValue(null, 'string'))).toBe('')
    expect(convertValue({ a: 1 }, 'string').ok).toBe(false)
  })

  it('converts strings to typed values', () => {
    expect((valueOf(convertValue('2026-12-14', 'date')) as Date).toISOString()).toBe(
      '2026-12-14T00:00:00.000Z'
    )
    expect(
      (valueOf(convertValue('6ad1f7c68521dcc8bb4ad981', 'objectId')) as ObjectId).toHexString()
    ).toBe('6ad1f7c68521dcc8bb4ad981')
    expect(valueOf(convertValue('true', 'boolean'))).toBe(true)
    const regex = valueOf(convertValue('a.b', 'regex')) as BSONRegExp
    expect([regex.pattern, regex.options]).toEqual(['a.b', ''])
    const literal = valueOf(convertValue('/a/i', 'regex')) as BSONRegExp
    expect([literal.pattern, literal.options]).toEqual(['a', 'i'])
    expect((valueOf(convertValue('x()', 'code')) as Code).code).toBe('x()')
    expect(convertValue('not a date', 'date')).toEqual({
      ok: false,
      code: 'documentEditor:invalid.date'
    })
  })

  it('converts dates and numbers (milliseconds)', () => {
    const date = new Date('2026-12-14T09:12:44.318Z')
    expect(String(valueOf(convertValue(date, 'int64')))).toBe(String(date.getTime()))
    expect(
      (valueOf(convertValue(Long.fromNumber(date.getTime()), 'date')) as Date).toISOString()
    ).toBe(date.toISOString())
    expect(convertValue(new Int32(5), 'date').ok).toBe(true)
    expect(convertValue(new Double(1.5), 'date').ok).toBe(false)
  })

  it('converts an ObjectId to its creation date', () => {
    const date = valueOf(convertValue(new ObjectId('6ad1f7c68521dcc8bb4ad981'), 'date')) as Date
    expect(date.getTime()).toBe(0x6ad1f7c6 * 1000)
  })

  it('converts booleans and numbers', () => {
    expect(canonical(valueOf(convertValue(true, 'int32')))).toBe(canonical(new Int32(1)))
    expect(valueOf(convertValue(new Double(0), 'boolean'))).toBe(false)
    expect(valueOf(convertValue(Long.fromInt(3), 'boolean'))).toBe(true)
  })

  it('converts between Binary and UUID', () => {
    const uuid = Binary.createFromHexString('00112233445566778899aabbccddeeff', 4)
    const binary = valueOf(convertValue(uuid, 'binary')) as Binary
    expect([binary.sub_type, binary.toString('hex')]).toEqual([
      0,
      '00112233445566778899aabbccddeeff'
    ])
    const back = valueOf(convertValue(binary, 'uuid')) as Binary
    expect(back.sub_type).toBe(4)
    expect(convertValue(new Binary(new Uint8Array(3), 0), 'uuid').ok).toBe(false)
    expect(
      (valueOf(convertValue('00112233-4455-6677-8899-aabbccddeeff', 'uuid')) as Binary).sub_type
    ).toBe(4)
  })

  it('converts to the types without a value and to containers', () => {
    expect(valueOf(convertValue('x', 'null'))).toBeNull()
    expect((valueOf(convertValue('x', 'minKey')) as MinKey)._bsontype).toBe('MinKey')
    expect(valueOf(convertValue('x', 'object'))).toEqual({})
    expect(valueOf(convertValue('x', 'array'))).toEqual(['x'])
    expect(valueOf(convertValue({ a: 1 }, 'array'))).toEqual([])
    expect(valueOf(convertValue(null, 'array'))).toEqual([])
  })

  it('refuses converting values without a value or containers to scalars', () => {
    expect(convertValue(null, 'int32').ok).toBe(false)
    expect(convertValue([1], 'int32').ok).toBe(false)
    expect(convertValue(new MinKey(), 'date').ok).toBe(false)
    expect(convertValue(new BSONSymbol('s'), 'string').ok).toBe(false)
  })
})

describe('defaultValueFor', () => {
  it('gives a value of the right type for every type', () => {
    for (const type of ALL_TYPES) expect(editableTypeOf(defaultValueFor(type)), type).toBe(type)
  })

  it('never gives plain JS numbers', () => {
    expect(canonical(defaultValueFor('int32'))).toBe(canonical(new Int32(0)))
    expect(canonical(defaultValueFor('int64'))).toBe(canonical(Long.fromInt(0)))
    expect(canonical(defaultValueFor('double'))).toBe(canonical(new Double(0)))
    expect(String(defaultValueFor('decimal128'))).toBe('0')
  })

  it('gives fresh random UUIDs (version 4)', () => {
    const a = formatEditableValue(defaultValueFor('uuid'), 'uuid')
    const b = formatEditableValue(defaultValueFor('uuid'), 'uuid')
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})
