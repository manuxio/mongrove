/**
 * Chart settings of a query or aggregation tab (features/query-charts.md, "Settings"): kept
 * with the tab and restored with it, so every value read back is normalised (old tabs have
 * none, damaged snapshots fall back field by field). Pure, unit-tested.
 */
import type { JsonValue } from '@shared/bson-serialize'
import { DEFAULT_CHART_DOCUMENTS, MAX_CHART_DOCUMENTS, type ChartSort } from '@shared/types/charts'
import { firstSuitable, type FieldInfo } from './field-discovery'

export const CHART_TYPES = [
  'timeseries',
  'histogram',
  'bars',
  'scatter',
  'heatmap',
  'single'
] as const
export type ChartType = (typeof CHART_TYPES)[number]

export const AGGREGATES = ['count', 'sum', 'avg', 'min', 'max'] as const
export type Aggregate = (typeof AGGREGATES)[number]

export const SINGLE_AGGREGATES = ['count', 'sum', 'avg', 'min', 'max', 'latest'] as const
export type SingleAggregate = (typeof SINGLE_AGGREGATES)[number]

export const TIME_BUCKETS = ['none', 'auto', 'minute', 'hour', 'day', 'week', 'month'] as const
export type TimeBucket = (typeof TIME_BUCKETS)[number]

export const SERIES_STYLES = ['line', 'points', 'linePoints', 'area', 'bars'] as const
export type SeriesStyle = (typeof SERIES_STYLES)[number]

export const TOP_N = [5, 10, 20, 50] as const
export type TopN = (typeof TOP_N)[number]

export type TimeZoneMode = 'local' | 'utc'

export interface TimeSeriesSettings {
  /** Date (or ObjectId) field. */
  x: string
  /** Numeric field; '' = count of documents. */
  y: string
  bucket: TimeBucket
  aggregate: Aggregate
  style: SeriesStyle
  /** Category field; '' = one series. */
  splitBy: string
}

export interface HistogramSettings {
  field: string
  /** Number of bins; 0 = Auto (Freedman–Diaconis, 5–100). */
  bins: number
}

export interface BarsSettings {
  category: string
  /** Numeric field; '' = count. */
  y: string
  aggregate: Aggregate
  topN: TopN
  sortBy: 'value' | 'label'
  orientation: 'vertical' | 'horizontal'
}

export interface ScatterSettings {
  x: string
  y: string
  /** Category field; '' = one colour. */
  colorBy: string
}

export interface HeatmapSettings {
  field: string
  /** Numeric field; '' = count. */
  y: string
  aggregate: Aggregate
}

export interface SingleSettings {
  /** Numeric field ('' with `count`). */
  field: string
  aggregate: SingleAggregate
}

export interface ChartSettings {
  type: ChartType
  /** Documents read, 1 … 100,000. */
  maxDocuments: number
  /** null = the default (the query's sort; for time series the X field, descending). */
  sort: ChartSort | null
  /** Time zone of time buckets and of the heatmap. */
  timeZone: TimeZoneMode
  /** The settings column is shown. */
  settingsOpen: boolean
  timeseries: TimeSeriesSettings
  histogram: HistogramSettings
  bars: BarsSettings
  scatter: ScatterSettings
  heatmap: HeatmapSettings
  single: SingleSettings
}

export const MAX_HISTOGRAM_BINS = 100

export function createChartSettings(): ChartSettings {
  return {
    type: 'timeseries',
    maxDocuments: DEFAULT_CHART_DOCUMENTS,
    sort: null,
    timeZone: 'local',
    settingsOpen: true,
    timeseries: { x: '', y: '', bucket: 'auto', aggregate: 'count', style: 'line', splitBy: '' },
    histogram: { field: '', bins: 0 },
    bars: {
      category: '',
      y: '',
      aggregate: 'count',
      topN: 10,
      sortBy: 'value',
      orientation: 'vertical'
    },
    scatter: { x: '', y: '', colorBy: '' },
    heatmap: { field: '', y: '', aggregate: 'count' },
    single: { field: '', aggregate: 'count' }
  }
}

// ---------------------------------------------------------------------------------------------
// Normalisation (snapshots from disk or another window)

const MAX_PATH_LENGTH = 1024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function oneOf<T extends string | number>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.find((item) => item === value) ?? fallback
}

function path(value: unknown): string {
  return typeof value === 'string' &&
    value.length <= MAX_PATH_LENGTH &&
    !value.includes('\0') &&
    (value === '' || value.split('.').every((s) => s.length > 0 && !s.startsWith('$')))
    ? value
    : ''
}

function integerIn(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback
}

function sortFrom(value: unknown): ChartSort | null {
  if (!isRecord(value)) return null
  const field = path(value['field'])
  const direction = value['direction']
  if (field === '' || (direction !== 1 && direction !== -1)) return null
  return { field, direction }
}

/** Settings from a snapshot: missing or invalid values keep the default one by one. */
export function normalizeChartSettings(value: unknown): ChartSettings {
  const base = createChartSettings()
  if (!isRecord(value)) return base
  const section = (key: string): Record<string, unknown> => {
    const section = value[key]
    return isRecord(section) ? section : {}
  }
  const ts = section('timeseries')
  const hist = section('histogram')
  const bars = section('bars')
  const scatter = section('scatter')
  const heat = section('heatmap')
  const single = section('single')
  const timeseries: TimeSeriesSettings = {
    x: path(ts['x']),
    y: path(ts['y']),
    bucket: oneOf(TIME_BUCKETS, ts['bucket'], base.timeseries.bucket),
    aggregate: oneOf(AGGREGATES, ts['aggregate'], base.timeseries.aggregate),
    style: oneOf(SERIES_STYLES, ts['style'], base.timeseries.style),
    splitBy: path(ts['splitBy'])
  }
  return {
    type: oneOf(CHART_TYPES, value['type'], base.type),
    maxDocuments: integerIn(value['maxDocuments'], 1, MAX_CHART_DOCUMENTS, base.maxDocuments),
    sort: sortFrom(value['sort']),
    timeZone: oneOf<TimeZoneMode>(['local', 'utc'], value['timeZone'], base.timeZone),
    settingsOpen: typeof value['settingsOpen'] === 'boolean' ? value['settingsOpen'] : true,
    timeseries: fixTimeSeries(timeseries),
    histogram: {
      field: path(hist['field']),
      bins: integerIn(hist['bins'], 0, MAX_HISTOGRAM_BINS, 0)
    },
    bars: {
      category: path(bars['category']),
      y: path(bars['y']),
      aggregate: oneOf(AGGREGATES, bars['aggregate'], base.bars.aggregate),
      topN: oneOf(TOP_N, bars['topN'], base.bars.topN),
      sortBy: oneOf<'value' | 'label'>(['value', 'label'], bars['sortBy'], base.bars.sortBy),
      orientation: oneOf<'vertical' | 'horizontal'>(
        ['vertical', 'horizontal'],
        bars['orientation'],
        base.bars.orientation
      )
    },
    scatter: {
      x: path(scatter['x']),
      y: path(scatter['y']),
      colorBy: path(scatter['colorBy'])
    },
    heatmap: {
      field: path(heat['field']),
      y: path(heat['y']),
      aggregate: oneOf(AGGREGATES, heat['aggregate'], base.heatmap.aggregate)
    },
    single: {
      field: path(single['field']),
      aggregate: oneOf(SINGLE_AGGREGATES, single['aggregate'], base.single.aggregate)
    }
  }
}

/** A count has no "one point per document": it needs a time bucket. */
export function fixTimeSeries(settings: TimeSeriesSettings): TimeSeriesSettings {
  return settings.y === '' && settings.bucket === 'none'
    ? { ...settings, bucket: 'auto' }
    : settings
}

/** The settings as plain JSON (snapshots); only strings, numbers, booleans and null. */
export function chartSettingsToJson(settings: ChartSettings): JsonValue {
  return JSON.parse(JSON.stringify(settings)) as JsonValue
}

// ---------------------------------------------------------------------------------------------
// Derived values

/** The fields the current chart type plots (what the read projects). */
export function usedFields(settings: ChartSettings): string[] {
  const fields: string[] = []
  const add = (...paths: string[]): void => {
    for (const p of paths) if (p !== '' && !fields.includes(p)) fields.push(p)
  }
  switch (settings.type) {
    case 'timeseries':
      add(settings.timeseries.x, settings.timeseries.y, settings.timeseries.splitBy)
      break
    case 'histogram':
      add(settings.histogram.field)
      break
    case 'bars':
      add(settings.bars.category, settings.bars.y)
      break
    case 'scatter':
      add(settings.scatter.x, settings.scatter.y, settings.scatter.colorBy)
      break
    case 'heatmap':
      add(settings.heatmap.field, settings.heatmap.y)
      break
    case 'single':
      if (settings.single.aggregate !== 'count') add(settings.single.field)
      break
  }
  if (settings.sort) add(settings.sort.field)
  return fields
}

/**
 * The sort of the read: the chosen one; else for time series the X field descending (the
 * latest documents); else none (the query's own sort).
 */
export function effectiveSort(settings: ChartSettings): ChartSort | null {
  if (settings.sort) return settings.sort
  if (settings.type === 'timeseries' && settings.timeseries.x !== '') {
    return { field: settings.timeseries.x, direction: -1 }
  }
  return null
}

/**
 * Fills the empty field pickers of the current chart type with the first suitable field
 * found in the documents. Returns the same object when nothing changes.
 */
export function fillDefaults(settings: ChartSettings, fields: readonly FieldInfo[]): ChartSettings {
  if (fields.length === 0) return settings
  switch (settings.type) {
    case 'timeseries': {
      if (settings.timeseries.x !== '') return settings
      const x = firstSuitable(fields, 'timeOrObjectId')
      return x === '' ? settings : { ...settings, timeseries: { ...settings.timeseries, x } }
    }
    case 'histogram': {
      if (settings.histogram.field !== '') return settings
      const field = firstSuitable(fields, 'number') || firstSuitable(fields, 'time')
      return field === '' ? settings : { ...settings, histogram: { ...settings.histogram, field } }
    }
    case 'bars': {
      if (settings.bars.category !== '') return settings
      const category = firstSuitable(fields, 'category')
      return category === '' ? settings : { ...settings, bars: { ...settings.bars, category } }
    }
    case 'scatter': {
      const { x: oldX, y: oldY } = settings.scatter
      if (oldX !== '' && oldY !== '') return settings
      const x = oldX || firstSuitable(fields, 'numberOrTime', [oldY])
      const y = oldY || firstSuitable(fields, 'number', [x])
      if (x === oldX && y === oldY) return settings
      return { ...settings, scatter: { ...settings.scatter, x, y } }
    }
    case 'heatmap': {
      if (settings.heatmap.field !== '') return settings
      const field = firstSuitable(fields, 'timeOrObjectId')
      return field === '' ? settings : { ...settings, heatmap: { ...settings.heatmap, field } }
    }
    case 'single':
      return settings
  }
}
