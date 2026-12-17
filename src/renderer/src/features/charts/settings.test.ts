import { describe, expect, it } from 'vitest'
import type { FieldInfo } from './field-discovery'
import {
  chartSettingsToJson,
  createChartSettings,
  effectiveSort,
  fillDefaults,
  normalizeChartSettings,
  usedFields
} from './settings'

const fields: FieldInfo[] = [
  { path: '_id', kinds: ['objectId'], count: 10, array: false },
  { path: 'at', kinds: ['date'], count: 10, array: false },
  { path: 'amount', kinds: ['number'], count: 9, array: false },
  { path: 'status', kinds: ['string'], count: 10, array: false }
]

describe('normalizeChartSettings', () => {
  it('gives the defaults for old tabs and damaged values', () => {
    expect(normalizeChartSettings(undefined)).toEqual(createChartSettings())
    expect(normalizeChartSettings('x')).toEqual(createChartSettings())
  })

  it('keeps valid values and drops invalid ones one by one', () => {
    const restored = normalizeChartSettings({
      type: 'bars',
      maxDocuments: 500_000,
      sort: { field: 'at', direction: 1 },
      timeZone: 'utc',
      bars: { category: 'status', topN: 20, orientation: 'sideways', y: '$bad' },
      timeseries: { x: 'at', y: '', bucket: 'none' }
    })
    expect(restored.type).toBe('bars')
    expect(restored.maxDocuments).toBe(1000)
    expect(restored.sort).toEqual({ field: 'at', direction: 1 })
    expect(restored.timeZone).toBe('utc')
    expect(restored.bars).toMatchObject({
      category: 'status',
      topN: 20,
      orientation: 'vertical',
      y: ''
    })
    // A count needs time buckets.
    expect(restored.timeseries.bucket).toBe('auto')
  })

  it('round-trips through JSON', () => {
    const settings = {
      ...createChartSettings(),
      type: 'scatter' as const,
      sort: { field: 'a', direction: -1 as const }
    }
    expect(normalizeChartSettings(chartSettingsToJson(settings))).toEqual(settings)
  })
})

describe('derived values', () => {
  it('lists the fields of the current chart type and the sort', () => {
    const settings = {
      ...createChartSettings(),
      sort: { field: 'n', direction: 1 as const },
      timeseries: { ...createChartSettings().timeseries, x: 'at', y: 'amount', splitBy: 'status' }
    }
    expect(usedFields(settings)).toEqual(['at', 'amount', 'status', 'n'])
    expect(usedFields({ ...settings, type: 'single', sort: null })).toEqual([])
  })

  it('sorts time series by X descending unless a sort is chosen', () => {
    const settings = {
      ...createChartSettings(),
      timeseries: { ...createChartSettings().timeseries, x: 'at' }
    }
    expect(effectiveSort(settings)).toEqual({ field: 'at', direction: -1 })
    expect(effectiveSort({ ...settings, type: 'bars' })).toBeNull()
    expect(effectiveSort({ ...settings, sort: { field: 'amount', direction: 1 } })).toEqual({
      field: 'amount',
      direction: 1
    })
  })

  it('fills empty pickers with suitable fields, once', () => {
    const settings = createChartSettings()
    const filled = fillDefaults(settings, fields)
    expect(filled.timeseries.x).toBe('at')
    expect(fillDefaults(filled, fields)).toBe(filled)
    expect(fillDefaults({ ...settings, type: 'bars' }, fields).bars.category).toBe('status')
    expect(fillDefaults({ ...settings, type: 'scatter' }, fields).scatter).toMatchObject({
      x: 'at',
      y: 'amount'
    })
    expect(fillDefaults(settings, [])).toBe(settings)
  })
})
