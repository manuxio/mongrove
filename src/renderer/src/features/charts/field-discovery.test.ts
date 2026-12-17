import { Int32, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import { discoverFields, firstSuitable, suitableFields } from './field-discovery'

const docs = [
  {
    _id: new ObjectId(),
    at: new Date(0),
    amount: new Int32(5),
    status: 'paid',
    customer: { city: 'Rome' },
    tags: ['a']
  },
  { _id: new ObjectId(), at: new Date(1), amount: 'n/a', status: 'open', customer: { city: null } },
  { _id: new ObjectId(), lines: [{ qty: new Int32(1) }, { qty: new Int32(2) }] }
]

describe('discoverFields', () => {
  const fields = discoverFields(docs)
  const byPath = new Map(fields.map((f) => [f.path, f]))

  it('lists dotted paths with their kinds and document counts', () => {
    expect(byPath.get('customer.city')).toMatchObject({ kinds: ['string'], count: 1 })
    expect(byPath.get('amount')?.kinds.sort()).toEqual(['number', 'string'])
    expect(byPath.get('amount')?.count).toBe(2)
    expect(byPath.get('_id')).toMatchObject({ kinds: ['objectId'], count: 3 })
  })

  it('goes into arrays of sub-documents and marks arrays', () => {
    expect(byPath.get('lines.qty')).toMatchObject({ kinds: ['number'], count: 1, array: true })
    expect(byPath.get('tags')).toMatchObject({ array: true })
  })

  it('sorts by how many documents have the field', () => {
    expect(fields[0]?.path).toBe('_id')
  })
})

describe('suitable fields', () => {
  const fields = discoverFields(docs)

  it('filters by role', () => {
    expect(suitableFields(fields, 'time').map((f) => f.path)).toEqual(['at'])
    expect(suitableFields(fields, 'timeOrObjectId').map((f) => f.path)).toContain('_id')
  })

  it('prefers a date over _id, a string category, a plain number', () => {
    expect(firstSuitable(fields, 'timeOrObjectId')).toBe('at')
    expect(firstSuitable(fields, 'category')).toBe('status')
    expect(firstSuitable(fields, 'number')).toBe('amount')
    expect(firstSuitable(fields, 'number', ['amount'])).toBe('lines.qty')
  })
})
