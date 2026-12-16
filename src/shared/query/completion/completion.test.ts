import { describe, expect, it } from 'vitest'
import type { SampledField, SchemaSample } from '../../types/schema-sample'
import {
  applyCompletion,
  closestName,
  completionContext,
  completionItems,
  editDistance,
  keyText,
  scanKeys,
  unknownFields,
  type CompletionFieldKind
} from './index'

const field = (path: string, ...types: string[]): SampledField => ({
  path,
  count: 1,
  types: (types.length ? types : ['string']).map((type) => ({ type, count: 1 }))
})

const FIELDS: SampledField[] = [
  field('_id', 'objectId'),
  field('address', 'object'),
  field('address.city'),
  field('address.zip', 'int', 'string'),
  field('customerId', 'objectId'),
  field('items', 'array'),
  field('items.sku'),
  field('status')
]

const SAMPLE: SchemaSample = { sampled: 10, fields: FIELDS, truncated: false }

/** Context at the `|` marker. */
function at(
  source: string,
  kind: CompletionFieldKind = 'filter'
): ReturnType<typeof completionContext> {
  const caret = source.indexOf('|')
  return completionContext(source.replace('|', ''), caret, kind)
}

function labels(source: string, kind: CompletionFieldKind = 'filter'): string[] {
  const context = at(source, kind)
  return context ? completionItems(FIELDS, context).map((i) => i.label) : []
}

describe('completionContext', () => {
  it('finds key positions after { and ,', () => {
    expect(at('{|')).toMatchObject({ prefix: '', quote: null, scope: { base: [] } })
    expect(at('{ a: 1, st|')).toMatchObject({ prefix: 'st', start: 8, end: 10 })
    expect(at('{ st|atus: 1 }')).toMatchObject({ prefix: 'st', start: 2, end: 8 })
  })

  it('handles quoted keys', () => {
    const context = at('{ "addr|" }')
    expect(context).toMatchObject({ prefix: 'addr', quote: '"', start: 3, end: 7 })
    expect(at("{ 'a|")).toMatchObject({ prefix: 'a', quote: "'" })
  })

  it('is null in value positions, strings, comments and outside objects', () => {
    expect(at('{ a: |')).toBeNull()
    expect(at('{ a: "x|')).toBeNull()
    expect(at('{ a: 1 } |')).toBeNull()
    expect(at('|')).toBeNull()
    expect(at('{ // st|')).toBeNull()
    expect(at('{ a: /x{|/ ')).toBeNull()
    expect(at('{ a: [1, |')).toBeNull()
  })

  it('tracks nested scopes', () => {
    expect(at('{ address: { c|')).toMatchObject({
      scope: { base: ['address'], fields: true, operators: 'field' }
    })
    expect(at('{ $or: [ { a: 1 }, { |')).toMatchObject({
      scope: { base: [], fields: true, operators: 'root' }
    })
    expect(at('{ items: { $elemMatch: { s|')).toMatchObject({
      scope: { base: ['items'], fields: true }
    })
    expect(at('{ age: { $not: { |')).toMatchObject({ scope: { fields: false, operators: 'field' } })
    // Opaque: $expr, function bodies, arrays of values.
    expect(at('{ $expr: { |')).toBeNull()
    expect(at('{ $where: function() { |')).toBeNull()
    expect(at('{ tags: [ { |')).toBeNull()
  })

  it('uses projection and sort scopes', () => {
    expect(at('{ |', 'projection')).toMatchObject({ scope: { operators: null } })
    expect(at('{ items: { |', 'projection')).toMatchObject({
      scope: { fields: false, operators: 'projection' }
    })
    expect(at('{ score: { |', 'sort')).toMatchObject({ scope: { operators: 'sort' } })
  })

  it('skips values that look like structure', () => {
    expect(at('{ a: "}", b: ObjectId("x"), c: new Date(1), d: /[}]/i, |')).not.toBeNull()
  })
})

describe('completionItems', () => {
  it('suggests dotted paths at the top level, best matches first', () => {
    expect(labels('{ |').slice(0, 4)).toEqual(['_id', 'address', 'customerId', 'items'])
    expect(labels('{ ci|')).toEqual(['address.city'])
    expect(labels('{ add|')).toEqual(['address', 'address.city', 'address.zip'])
  })

  it('suggests relative names in nested objects', () => {
    expect(labels('{ address: { |')).toEqual(['city', 'zip'])
  })

  it('suggests operators after a $', () => {
    expect(labels('{ $|')).toContain('$or')
    expect(labels('{ age: { $gt|')).toEqual(['$gt', '$gte'])
    expect(labels('{ age: { $not: { |')).toContain('$regex')
    expect(labels('{ items: { $|', 'projection')).toEqual(['$slice', '$elemMatch', '$meta'])
  })

  it('carries types and counts', () => {
    const context = at('{ address.z|')
    expect(context).not.toBeNull()
    const [item] = completionItems(FIELDS, context!)
    expect(item).toMatchObject({ label: 'address.zip', types: ['int', 'string'], count: 1 })
  })

  it('quotes keys that are not identifiers', () => {
    expect(keyText('status', null)).toBe('status')
    expect(keyText('address.city', null)).toBe('"address.city"')
    expect(keyText("it's", "'")).toBe("it\\'s")
    const source = '{ ci|: 1 }'
    const context = at(source)!
    const [item] = completionItems(FIELDS, context)
    expect(applyCompletion(source.replace('|', ''), context, item!)).toEqual({
      text: '{ "address.city": 1 }',
      caret: 16
    })
  })

  it('replaces only the quoted content', () => {
    const source = '{ "ci|" }'
    const context = at(source)!
    const [item] = completionItems(FIELDS, context)
    expect(applyCompletion(source.replace('|', ''), context, item!).text).toBe('{ "address.city" }')
  })
})

describe('scanKeys', () => {
  it('lists field keys with their full paths', () => {
    const keys = scanKeys('{ a: 1, "b.c": { $gt: 2 }, d: { e: 1 }, $or: [{ f: 1 }] }', 'filter')
    expect(keys.map((k) => k.path.join('.'))).toEqual(['a', 'b.c', 'd', 'd.e', 'f'])
    expect(keys[1]).toMatchObject({ quote: '"', start: 8, end: 13 })
  })
})

describe('unknownFields', () => {
  it('reports fields missing from the sample with a suggestion', () => {
    const text = '{ customerID: 1, status: "x", address: { citty: 1 } }'
    const result = unknownFields(text, 'filter', SAMPLE)
    expect(result.map((r) => [r.path, r.suggestion, r.replacement])).toEqual([
      ['customerID', 'customerId', 'customerId'],
      ['address.citty', 'address.city', 'city']
    ])
  })

  it('accepts array indexes and positional operators', () => {
    expect(unknownFields('{ "items.0.sku": 1, "items.$.sku": 1 }', 'filter', SAMPLE)).toEqual([])
  })

  it('keeps the quotes of the token', () => {
    const [result] = unknownFields("{ 'staus': 1 }", 'sort', SAMPLE)
    expect(result).toMatchObject({ suggestion: 'status', replacement: "'status'" })
  })

  it('reports nothing for an empty or truncated sample', () => {
    expect(unknownFields('{ x: 1 }', 'filter', null)).toEqual([])
    expect(unknownFields('{ x: 1 }', 'filter', { ...SAMPLE, sampled: 0 })).toEqual([])
    expect(unknownFields('{ x: 1 }', 'filter', { ...SAMPLE, truncated: true })).toEqual([])
  })

  it('has no suggestion when nothing is close', () => {
    expect(unknownFields('{ zzzzzz: 1 }', 'filter', SAMPLE)[0]?.suggestion).toBeNull()
  })
})

describe('edit distance', () => {
  it('counts transpositions as one edit', () => {
    expect(editDistance('status', 'stauts')).toBe(1)
    expect(editDistance('kitten', 'sitting')).toBe(3)
    expect(editDistance('abc', 'abcdefgh', 2)).toBe(3)
  })

  it('prefers a case-insensitive match', () => {
    expect(closestName('CUSTOMERID', ['customer', 'customerId'])).toBe('customerId')
    expect(closestName('x', ['customerId'])).toBeNull()
  })
})
