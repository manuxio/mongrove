import { describe, expect, it } from 'vitest'
import type { SchemaSample } from '@shared/types/schema-sample'
import { emptyResultHints, MAX_FIELD_HINTS } from './empty-result-hint'

function sample(paths: string[], extra: Partial<SchemaSample> = {}): SchemaSample {
  return {
    sampled: 1000,
    fields: paths.map((path) => ({ path, count: 10, types: [{ type: 'string', count: 10 }] })),
    truncated: false,
    ...extra
  }
}

const SAMPLE = sample(['_id', 'customerId', 'status', 'address', 'address.city'])

describe('emptyResultHints', () => {
  it('suggests the field with a different case and rewrites only that key', () => {
    expect(emptyResultHints('{ customerID: 5, status: "open" }', SAMPLE)).toEqual([
      {
        field: 'customerID',
        suggestion: 'customerId',
        fixedFilter: '{ customerId: 5, status: "open" }'
      }
    ])
  })

  it('suggests close typos and keeps quotes', () => {
    expect(emptyResultHints('{ "stauts": "open" }', SAMPLE)).toEqual([
      { field: 'stauts', suggestion: 'status', fixedFilter: '{ "status": "open" }' }
    ])
  })

  it('checks nested paths at their own level', () => {
    expect(emptyResultHints('{ "address.City": "Rome" }', SAMPLE)).toEqual([
      {
        field: 'address.City',
        suggestion: 'address.city',
        fixedFilter: '{ "address.city": "Rome" }'
      }
    ])
  })

  it('names unknown fields without a close match', () => {
    expect(emptyResultHints('{ zzz: 1 }', SAMPLE)).toEqual([
      { field: 'zzz', suggestion: null, fixedFilter: null }
    ])
  })

  it('reports nothing for known fields, operators, empty or truncated samples', () => {
    expect(emptyResultHints('{ status: "x", $or: [{ customerId: 1 }] }', SAMPLE)).toEqual([])
    expect(emptyResultHints('', SAMPLE)).toEqual([])
    expect(emptyResultHints('{ customerID: 1 }', sample([], { sampled: 0 }))).toEqual([])
    expect(emptyResultHints('{ customerID: 1 }', { ...SAMPLE, truncated: true })).toEqual([])
    expect(emptyResultHints('{ customerID: 1 }', null)).toEqual([])
  })

  it('names at most a few fields', () => {
    expect(emptyResultHints('{ a1: 1, a2: 2, a3: 3, a4: 4, a5: 5 }', SAMPLE)).toHaveLength(
      MAX_FIELD_HINTS
    )
  })
})
