import { ObjectId } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { fieldCompletions, fieldContext, fieldPaths, isInternalCompletion } from './completion'

describe('isInternalCompletion', () => {
  it('hides underscore members unless typed', () => {
    expect(isInternalCompletion('db._baseOptions', 'db.')).toBe(true)
    expect(isInternalCompletion('db.items._getSampleDocs', 'db.items.')).toBe(true)
    expect(isInternalCompletion('db._baseOptions', 'db._b')).toBe(false)
    expect(isInternalCompletion('db.items', 'db.it')).toBe(false)
  })
})

describe('fieldContext', () => {
  it('finds the collection and the key being typed', () => {
    expect(fieldContext('db.items.find({ al')).toEqual({
      collection: 'items',
      start: 16,
      prefix: 'al',
      quote: ''
    })
    expect(fieldContext('db.getCollection("my items").find({ a: 1, "be')).toMatchObject({
      collection: 'my items',
      prefix: 'be',
      quote: '"'
    })
    expect(fieldContext('db.items.updateMany({ ')).toMatchObject({ prefix: '' })
  })

  it('ignores code outside a supported call or after it', () => {
    expect(fieldContext('const x = { al')).toBeNull()
    expect(fieldContext('db.items.find({ a: 1 }); x = { al')).toBeNull()
    expect(fieldContext('db.items.insertOne({ al')).toBeNull()
    expect(fieldContext('db.items.find({ a: "x')).toBeNull()
  })
})

describe('fieldPaths', () => {
  it('lists nested paths and treats BSON values as leaves', () => {
    const docs = [
      { _id: new ObjectId(), alpha: 1, beta: { gamma: 2, delta: { e: 1 } } },
      { alpha: 2, when: new Date(), list: [{ x: 1 }] }
    ]
    expect(fieldPaths(docs)).toEqual([
      '_id',
      'alpha',
      'beta',
      'beta.delta',
      'beta.delta.e',
      'beta.gamma',
      'list',
      'when'
    ])
  })
})

describe('fieldCompletions', () => {
  const fields = ['alpha', 'alphabet', 'beta', 'beta.gamma']

  it('returns the whole code with the field, identifiers only when unquoted', () => {
    const code = 'db.items.find({ '
    const context = fieldContext(code)!
    expect(fieldCompletions(code, context, fields)).toEqual([
      'db.items.find({ alpha',
      'db.items.find({ alphabet',
      'db.items.find({ beta'
    ])
  })

  it('offers dotted paths inside quotes', () => {
    const code = 'db.items.find({ "be'
    const context = fieldContext(code)!
    expect(fieldCompletions(code, context, fields)).toEqual([
      'db.items.find({ "beta',
      'db.items.find({ "beta.gamma'
    ])
  })

  it('skips the exact typed key', () => {
    const code = 'db.items.find({ alpha'
    expect(fieldCompletions(code, fieldContext(code)!, fields)).toEqual([
      'db.items.find({ alphabet'
    ])
  })
})
