import { describe, expect, it } from 'vitest'
import { cellKey, collectColumns, fieldValue } from './table-model'

describe('collectColumns', () => {
  it('is the union of top-level fields in first-seen order, _id first', () => {
    expect(
      collectColumns([
        { callId: 'a', _id: 1, direction: 'in' },
        { _id: 2, cost: 3, callId: 'b' },
        { recorded: true }
      ])
    ).toEqual(['_id', 'callId', 'direction', 'cost', 'recorded'])
  })

  it('works without _id and ignores non-documents', () => {
    expect(collectColumns([{ b: 1 }, null, 'x', { a: 1 }])).toEqual(['b', 'a'])
    expect(collectColumns([])).toEqual([])
  })
})

describe('fieldValue', () => {
  it('distinguishes a missing field from null', () => {
    expect(fieldValue({ a: null }, 'a')).toEqual({ present: true, value: null })
    expect(fieldValue({ a: null }, 'b')).toEqual({ present: false })
    expect(fieldValue('text', 'length')).toEqual({ present: false })
  })
})

describe('cellKey', () => {
  it('combines row and field', () => {
    expect(cellKey(3, 'caller')).toBe('3:caller')
  })
})
