import { Int32, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  getAtPath,
  hasPath,
  insertAfterPath,
  isPathPrefix,
  removeAtPath,
  renameAtPath,
  setAtPath
} from './paths'

const id = new ObjectId('6ad1f7c68521dcc8bb4ad981')

function sample(): Record<string, unknown> {
  return {
    _id: id,
    callId: 'c-1',
    caller: { number: '+39', country: 'IT' },
    legs: [{ duration: new Int32(10) }, { duration: new Int32(20) }, 'x'],
    recorded: true
  }
}

describe('getAtPath / hasPath', () => {
  const doc = sample()
  it('reads nested fields and array elements', () => {
    expect(getAtPath(doc, [])).toBe(doc)
    expect(getAtPath(doc, ['_id'])).toBe(id)
    expect(getAtPath(doc, ['caller', 'number'])).toBe('+39')
    expect(getAtPath(doc, ['legs', '1', 'duration'])).toEqual(new Int32(20))
    expect(getAtPath(doc, ['legs', '2'])).toBe('x')
  })
  it('returns undefined for missing paths', () => {
    expect(getAtPath(doc, ['nope'])).toBeUndefined()
    expect(getAtPath(doc, ['legs', '3'])).toBeUndefined()
    expect(getAtPath(doc, ['legs', '01'])).toBeUndefined()
    expect(getAtPath(doc, ['legs', 'length'])).toBeUndefined()
    expect(getAtPath(doc, ['callId', 'length'])).toBeUndefined()
    expect(getAtPath(doc, ['_id', 'id'])).toBeUndefined()
    expect(getAtPath(doc, ['toString'])).toBeUndefined()
  })
  it('tells whether a path exists, also for null values', () => {
    expect(hasPath({ a: null }, ['a'])).toBe(true)
    expect(hasPath({ a: null }, ['b'])).toBe(false)
    expect(hasPath(doc, ['legs', '2'])).toBe(true)
    expect(hasPath(doc, ['legs', '3'])).toBe(false)
  })
})

describe('setAtPath', () => {
  it('replaces a value in place, keeping key order and sharing the rest', () => {
    const doc = sample()
    const next = setAtPath(doc, ['callId'], 'c-2')
    expect(Object.keys(next)).toEqual(Object.keys(doc))
    expect(next.callId).toBe('c-2')
    expect(doc.callId).toBe('c-1')
    expect(next._id).toBe(id)
    expect(next.caller).toBe(doc.caller)
  })
  it('sets nested values, rebuilding only the containers on the path', () => {
    const doc = sample()
    const next = setAtPath(doc, ['legs', '0', 'duration'], new Int32(11))
    expect(getAtPath(next, ['legs', '0', 'duration'])).toEqual(new Int32(11))
    expect(getAtPath(doc, ['legs', '0', 'duration'])).toEqual(new Int32(10))
    expect((next.legs as unknown[])[1]).toBe((doc.legs as unknown[])[1])
    expect(next.caller).toBe(doc.caller)
  })
  it('adds a missing key at the end of its parent and appends to arrays', () => {
    const next = setAtPath(sample(), ['caller', 'name'], 'Ada')
    expect(Object.keys(next.caller as object)).toEqual(['number', 'country', 'name'])
    const appended = setAtPath(sample(), ['legs', '3'], 'y')
    expect(appended.legs).toHaveLength(4)
  })
  it('replaces the whole document for an empty path', () => {
    expect(setAtPath(sample(), [], { a: 1 })).toEqual({ a: 1 })
  })
  it('keeps __proto__ as an own key', () => {
    const next = setAtPath<Record<string, unknown>>({}, ['__proto__'], 'x')
    expect(Object.getPrototypeOf(next)).toBe(Object.prototype)
    expect(Object.keys(next)).toEqual(['__proto__'])
  })
  it('fails on missing parents and bad indexes', () => {
    expect(() => setAtPath(sample(), ['nope', 'a'], 1)).toThrow()
    expect(() => setAtPath(sample(), ['legs', '9'], 1)).toThrow()
    expect(() => setAtPath(sample(), ['callId', 'a'], 1)).toThrow()
  })
})

describe('removeAtPath', () => {
  it('removes a field keeping the order of the others', () => {
    const next = removeAtPath(sample(), ['caller'])
    expect(Object.keys(next)).toEqual(['_id', 'callId', 'legs', 'recorded'])
  })
  it('removes an array element and renumbers the rest', () => {
    const doc = sample()
    const next = removeAtPath(doc, ['legs', '0'])
    expect(next.legs).toEqual([{ duration: new Int32(20) }, 'x'])
    expect(doc.legs).toHaveLength(3)
  })
  it('ignores missing keys', () => {
    const doc = sample()
    expect(removeAtPath(doc, ['nope'])).toEqual(doc)
  })
})

describe('renameAtPath', () => {
  it('renames in place', () => {
    const next = renameAtPath(sample(), ['callId'], 'callRef')
    expect(Object.keys(next)).toEqual(['_id', 'callRef', 'caller', 'legs', 'recorded'])
    expect(next.callRef).toBe('c-1')
    const nested = renameAtPath(sample(), ['caller', 'number'], 'phone')
    expect(Object.keys(nested.caller as object)).toEqual(['phone', 'country'])
  })
  it('accepts the same key and refuses duplicates, arrays and missing keys', () => {
    const doc = sample()
    expect(renameAtPath(doc, ['callId'], 'callId')).toEqual(doc)
    expect(() => renameAtPath(doc, ['callId'], 'recorded')).toThrow(/Duplicate/)
    expect(() => renameAtPath(doc, ['legs', '0'], 'a')).toThrow()
    expect(() => renameAtPath(doc, ['nope'], 'a')).toThrow()
  })
})

describe('insertAfterPath', () => {
  it('inserts a field after another', () => {
    const next = insertAfterPath(sample(), ['callId'], 'note', '')
    expect(Object.keys(next)).toEqual(['_id', 'callId', 'note', 'caller', 'legs', 'recorded'])
    const nested = insertAfterPath(sample(), ['caller', 'number'], 'ext', '12')
    expect(Object.keys(nested.caller as object)).toEqual(['number', 'ext', 'country'])
  })
  it('inserts an array element after another, ignoring the key', () => {
    const next = insertAfterPath(sample(), ['legs', '0'], 'ignored', 'new')
    expect((next.legs as unknown[])[1]).toBe('new')
    expect(next.legs).toHaveLength(4)
  })
  it('refuses duplicates and missing anchors', () => {
    expect(() => insertAfterPath(sample(), ['callId'], 'recorded', 1)).toThrow()
    expect(() => insertAfterPath(sample(), ['nope'], 'a', 1)).toThrow()
  })
})

describe('isPathPrefix', () => {
  it('compares paths', () => {
    expect(isPathPrefix([], ['a'])).toBe(true)
    expect(isPathPrefix(['a'], ['a', 'b'])).toBe(true)
    expect(isPathPrefix(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(isPathPrefix(['a', 'c'], ['a', 'b'])).toBe(false)
    expect(isPathPrefix(['a', 'b'], ['a'])).toBe(false)
  })
})
