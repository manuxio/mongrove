import { Decimal128, Double, EJSON, Int32, Long, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { fieldPathText, formatDocumentArray, formatDocuments, formatValue } from './copy-format'

const doc = {
  _id: new ObjectId('6ad1f7c68521dcc8bb4ad981'),
  n: new Int32(5),
  big: Long.fromString('9007199254740993'),
  d: new Double(5),
  dec: Decimal128.fromString('0.0410'),
  at: new Date('2026-12-14T09:12:44.318Z')
}

describe('formatValue', () => {
  it('prints shell syntax indented', () => {
    expect(formatValue(doc, 'shell')).toBe(
      [
        '{',
        '  _id: ObjectId("6ad1f7c68521dcc8bb4ad981"),',
        '  n: 5,',
        '  big: NumberLong("9007199254740993"),',
        '  d: Double(5),',
        '  dec: NumberDecimal("0.0410"),',
        '  at: ISODate("2026-12-14T09:12:44.318Z")',
        '}'
      ].join('\n')
    )
  })

  it('prints relaxed Extended JSON', () => {
    const text = formatValue(doc, 'relaxed')
    expect(JSON.parse(text)).toEqual({
      _id: { $oid: '6ad1f7c68521dcc8bb4ad981' },
      n: 5,
      big: { $numberLong: '9007199254740993' },
      d: 5,
      dec: { $numberDecimal: '0.0410' },
      at: { $date: '2026-12-14T09:12:44.318Z' }
    })
    expect(text).toContain('\n  "n": 5')
  })

  it('relaxes like the bson package where no precision is lost', () => {
    const values = {
      i: new Int32(-5),
      l: Long.fromInt(7),
      d: new Double(1.5),
      nan: new Double(NaN),
      at: new Date('1969-12-31T23:59:59.000Z'),
      nested: [{ x: new Int32(1) }],
      s: 'x',
      n: null
    }
    expect(JSON.parse(formatValue(values, 'relaxed'))).toEqual(
      JSON.parse(EJSON.stringify(values, { relaxed: true }))
    )
  })

  it('keeps -0 as an explicit Double in relaxed mode (as the EJSON spec says)', () => {
    expect(JSON.parse(formatValue({ z: new Double(-0) }, 'relaxed'))).toEqual({
      z: { $numberDouble: '-0.0' }
    })
  })

  it('prints canonical Extended JSON that reads back with the same types', () => {
    const text = formatValue(doc, 'canonical')
    expect(JSON.parse(text)).toMatchObject({
      n: { $numberInt: '5' },
      d: { $numberDouble: '5.0' },
      at: { $date: { $numberLong: String(doc.at.getTime()) } }
    })
    const back = EJSON.parse(text, { relaxed: false }) as Record<string, unknown>
    expect(EJSON.stringify(back, { relaxed: false })).toBe(EJSON.stringify(doc, { relaxed: false }))
  })

  it('prints scalars', () => {
    expect(formatValue('x', 'shell')).toBe('"x"')
    expect(formatValue(new Int32(5), 'relaxed')).toBe('5')
    expect(formatValue(new Int32(5), 'canonical')).toBe('{\n  "$numberInt": "5"\n}')
  })
})

describe('formatDocuments', () => {
  it('separates documents with a blank line', () => {
    expect(formatDocuments([{ a: new Int32(1) }, { a: new Int32(2) }], 'shell')).toBe(
      '{\n  a: 1\n}\n\n{\n  a: 2\n}'
    )
    expect(formatDocuments([], 'shell')).toBe('')
  })
})

describe('formatDocumentArray', () => {
  it('wraps documents in one array', () => {
    expect(formatDocumentArray([{ a: new Int32(1) }, { a: new Int32(2) }], 'shell')).toBe(
      '[\n  {\n    a: 1\n  },\n  {\n    a: 2\n  }\n]'
    )
    expect(JSON.parse(formatDocumentArray([{ a: new Int32(1) }], 'canonical'))).toEqual([
      { a: { $numberInt: '1' } }
    ])
    expect(formatDocumentArray([], 'relaxed')).toBe('[]')
  })
})

describe('fieldPathText', () => {
  it('joins with dots', () => {
    expect(fieldPathText(['caller', 'number'])).toBe('caller.number')
    expect(fieldPathText(['legs', '0', 'duration'])).toBe('legs.0.duration')
    expect(fieldPathText([])).toBe('')
  })
})
