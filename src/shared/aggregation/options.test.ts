import { describe, expect, it } from 'vitest'
import { DEFAULT_AGGREGATION_OPTIONS } from '../types/aggregation'
import { AGGREGATION_ERROR_CODES } from './error-codes'
import {
  changedAggregationOptions,
  parseAggregationOption,
  parseAggregationOptions
} from './options'

describe('parseAggregationOption', () => {
  it('treats empty text as not set', () => {
    expect(parseAggregationOption('collation', '  ')).toEqual({ ok: true, value: undefined })
    expect(parseAggregationOption('hint', '')).toEqual({ ok: true, value: undefined })
  })

  it('parses collation and let as documents', () => {
    expect(parseAggregationOption('collation', "{ locale: 'fr', strength: 2 }")).toEqual({
      ok: true,
      value: { locale: 'fr', strength: 2 }
    })
    const result = parseAggregationOption('let', '{ since: ISODate("2024-01-01T00:00:00Z") }')
    expect(result.ok && (result.value as { since: unknown }).since).toBeInstanceOf(Date)
  })

  it('refuses values that are not documents', () => {
    expect(parseAggregationOption('let', '5')).toEqual({
      ok: false,
      error: { code: AGGREGATION_ERROR_CODES.expectedDocument }
    })
    expect(parseAggregationOption('collation', '{ locale: ').ok).toBe(false)
  })

  it('accepts a bare or quoted index name, or a key pattern', () => {
    expect(parseAggregationOption('hint', ' status_1 ')).toEqual({ ok: true, value: 'status_1' })
    expect(parseAggregationOption('hint', '"status_1"')).toEqual({ ok: true, value: 'status_1' })
    expect(parseAggregationOption('hint', '{ status: 1, at: -1 }')).toEqual({
      ok: true,
      value: { status: 1, at: -1 }
    })
    expect(parseAggregationOption('hint', '{}').ok).toBe(false)
    expect(parseAggregationOption('hint', '""').ok).toBe(false)
  })
})

describe('parseAggregationOptions', () => {
  it('keeps the defaults when nothing is set', () => {
    expect(parseAggregationOptions()).toEqual({
      ok: true,
      value: { allowDiskUse: true, bypassDocumentValidation: false }
    })
  })

  it('reports the first field that does not parse', () => {
    const result = parseAggregationOptions({
      ...DEFAULT_AGGREGATION_OPTIONS,
      hint: '{ a: }',
      let: '1'
    })
    expect(result.ok === false && result.field).toBe('hint')
  })

  it('counts the options that differ from the defaults', () => {
    expect(changedAggregationOptions(DEFAULT_AGGREGATION_OPTIONS)).toBe(0)
    expect(
      changedAggregationOptions({
        ...DEFAULT_AGGREGATION_OPTIONS,
        allowDiskUse: false,
        collation: '{ locale: "en" }'
      })
    ).toBe(2)
  })
})
