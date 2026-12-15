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
  Timestamp
} from 'bson'
import { describe, expect, it } from 'vitest'
import { diffDocuments, sameValue } from './diff'

const id = new ObjectId('6ad1f7c68521dcc8bb4ad981')

function original(): Record<string, unknown> {
  return {
    _id: id,
    callId: 'c-1',
    customerId: new Int32(20117),
    duration: new Int32(86),
    caller: { number: '+39', country: 'IT' },
    legs: [new Int32(1), new Int32(2)],
    recorded: true
  }
}

describe('sameValue', () => {
  it('compares numbers by type and value', () => {
    expect(sameValue(new Int32(5), new Int32(5))).toBe(true)
    expect(sameValue(new Int32(5), new Double(5))).toBe(false)
    expect(sameValue(new Int32(5), Long.fromInt(5))).toBe(false)
    expect(sameValue(new Double(0), new Double(-0))).toBe(false)
    expect(sameValue(new Double(NaN), new Double(NaN))).toBe(true)
    expect(
      sameValue(Long.fromString('9007199254740993'), Long.fromString('9007199254740993'))
    ).toBe(true)
    expect(
      sameValue(Long.fromString('9007199254740993'), Long.fromString('9007199254740992'))
    ).toBe(false)
    expect(sameValue(Decimal128.fromString('1.10'), Decimal128.fromString('1.1'))).toBe(false)
    expect(sameValue(Decimal128.fromString('1.10'), Decimal128.fromString('1.10'))).toBe(true)
    expect(sameValue(0, -0)).toBe(false)
    expect(sameValue(1, 1)).toBe(true)
  })

  it('compares other BSON values', () => {
    expect(sameValue(new ObjectId(id.toHexString()), id)).toBe(true)
    expect(sameValue(new ObjectId(), id)).toBe(false)
    expect(sameValue(new Date(5), new Date(5))).toBe(true)
    expect(sameValue(new Date(5), new Date(6))).toBe(false)
    expect(sameValue(new Binary(new Uint8Array([1]), 0), new Binary(new Uint8Array([1]), 0))).toBe(
      true
    )
    expect(sameValue(new Binary(new Uint8Array([1]), 0), new Binary(new Uint8Array([1]), 2))).toBe(
      false
    )
    expect(sameValue(new Timestamp({ t: 1, i: 2 }), new Timestamp({ t: 1, i: 2 }))).toBe(true)
    expect(sameValue(new Timestamp({ t: 1, i: 2 }), new Timestamp({ t: 1, i: 3 }))).toBe(false)
    expect(sameValue(new BSONRegExp('a', 'i'), new BSONRegExp('a', 'i'))).toBe(true)
    expect(sameValue(new BSONRegExp('a', 'i'), new BSONRegExp('a', 'm'))).toBe(false)
    expect(sameValue(/a/i, /a/i)).toBe(true)
    expect(sameValue(/a/i, /a/m)).toBe(false)
    expect(sameValue(new MinKey(), new MinKey())).toBe(true)
    expect(sameValue(new MinKey(), new MaxKey())).toBe(false)
    expect(sameValue(new Code('x'), new Code('x'))).toBe(true)
    expect(sameValue(new Code('x'), new Code('y'))).toBe(false)
    expect(sameValue(new BSONSymbol('s'), new BSONSymbol('s'))).toBe(true)
    expect(sameValue(new DBRef('c', id), new DBRef('c', id))).toBe(true)
    expect(sameValue(new DBRef('c', id), new DBRef('d', id))).toBe(false)
  })

  it('compares containers deeply with order significant', () => {
    expect(sameValue({ a: 1, b: [new Int32(1)] }, { a: 1, b: [new Int32(1)] })).toBe(true)
    expect(sameValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false)
    expect(sameValue([1, 2], [2, 1])).toBe(false)
    expect(sameValue([1], [1, 2])).toBe(false)
    expect(sameValue({}, [])).toBe(false)
    expect(sameValue(null, null)).toBe(true)
    expect(sameValue(null, {})).toBe(false)
    expect(sameValue('1', new Int32(1))).toBe(false)
  })
})

describe('diffDocuments', () => {
  it('finds no change in equal documents', () => {
    expect(diffDocuments(original(), original())).toEqual([])
  })

  it('reports a changed value', () => {
    const edited = { ...original(), callId: 'c-2' }
    expect(diffDocuments(original(), edited)).toEqual([
      { kind: 'value', path: ['callId'], before: 'c-1', after: 'c-2' }
    ])
  })

  it('reports a type change Int32 → Int64 even with the same number', () => {
    const edited = { ...original(), customerId: Long.fromInt(20117) }
    expect(diffDocuments(original(), edited)).toEqual([
      {
        kind: 'type',
        path: ['customerId'],
        before: new Int32(20117),
        after: Long.fromInt(20117),
        beforeType: 'int32',
        afterType: 'int64'
      }
    ])
  })

  it('reports added and removed fields, nested ones too', () => {
    const edited: Record<string, unknown> = { ...original(), note: 'hi' }
    delete edited.recorded
    edited.caller = { number: '+39' }
    const changes = diffDocuments(original(), edited)
    expect(changes).toEqual([
      { kind: 'removed', path: ['caller', 'country'], before: 'IT' },
      { kind: 'added', path: ['note'], after: 'hi' },
      { kind: 'removed', path: ['recorded'], before: true }
    ])
  })

  it('detects a rename at the same position', () => {
    const edited: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(original())) {
      edited[key === 'callId' ? 'callRef' : key] = value
    }
    expect(diffDocuments(original(), edited)).toEqual([
      { kind: 'renamed', path: ['callRef'], oldKey: 'callId', before: 'c-1', after: 'c-1' }
    ])
  })

  it('does not call it a rename when the value changed too', () => {
    const edited: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(original())) {
      if (key === 'callId') edited.callRef = 'other'
      else edited[key] = value
    }
    expect(diffDocuments(original(), edited).map((c) => c.kind)).toEqual(['added', 'removed'])
  })

  it('does not call it a rename when the position differs', () => {
    const { callId, ...rest } = original()
    const edited = { ...rest, callRef: callId }
    expect(diffDocuments(original(), edited).map((c) => c.kind)).toEqual(['added', 'removed'])
  })

  it('diffs arrays element by element', () => {
    const edited = { ...original(), legs: [new Int32(1), new Int32(3), new Int32(4)] }
    expect(diffDocuments(original(), edited)).toEqual([
      { kind: 'value', path: ['legs', '1'], before: new Int32(2), after: new Int32(3) },
      { kind: 'added', path: ['legs', '2'], after: new Int32(4) }
    ])
    const shorter = { ...original(), legs: [new Int32(1)] }
    expect(diffDocuments(original(), shorter)).toEqual([
      { kind: 'removed', path: ['legs', '1'], before: new Int32(2) }
    ])
  })

  it('reports a container replaced by a scalar as one type change', () => {
    const edited = { ...original(), caller: 'unknown' }
    const changes = diffDocuments(original(), edited)
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ kind: 'type', beforeType: 'object', afterType: 'string' })
  })

  it('reports a reordering as a change of the object', () => {
    const { _id, ...rest } = original()
    const reordered = { ...rest, _id }
    expect(diffDocuments(original(), reordered)).toEqual([
      { kind: 'value', path: [], before: original(), after: reordered }
    ])
    const nested = { ...original(), caller: { country: 'IT', number: '+39' } }
    expect(diffDocuments(original(), nested).map((c) => [c.kind, c.path])).toEqual([
      ['value', ['caller']]
    ])
  })

  it('reports type changes of values that are not editable', () => {
    const changes = diffDocuments({ a: new BSONSymbol('s') }, { a: 's' })
    expect(changes).toEqual([
      {
        kind: 'type',
        path: ['a'],
        before: new BSONSymbol('s'),
        after: 's',
        beforeType: null,
        afterType: 'string'
      }
    ])
  })

  it('lists changes in document order, outermost first', () => {
    const edited = {
      ...original(),
      callId: 'c-2',
      caller: { number: '+41', country: 'CH' },
      recorded: false
    }
    expect(diffDocuments(original(), edited).map((c) => c.path.join('.'))).toEqual([
      'callId',
      'caller.number',
      'caller.country',
      'recorded'
    ])
  })
})
