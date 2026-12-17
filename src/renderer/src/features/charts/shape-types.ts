/** Data shaped for a chart: what the chart, its Table and the CSV export show. */
import type { BucketUnit } from './time-buckets'

/** Points beyond which a scatter or an ungrouped time series is sampled. */
export const MAX_POINTS = 20_000
/** Series of a split time series before *Other*. */
export const SPLIT_TOP = 8
/** Colours of a scatter's colour-by before *Other*. */
export const SCATTER_TOP = 3

interface ShapeBase {
  /** Documents that gave a plotted value. */
  plotted: number
  /** Documents skipped (missing, null or wrong-type values). */
  skipped: number
}

export interface TimeSeries {
  /** Category label; '' for the only series. */
  name: string
  /** The *Other* series (always last, grey). */
  other: boolean
  /** [time ms, value]; null = no value in that bucket (a gap). */
  points: [number, number | null][]
  /** Index of each point's document (ungrouped series only, for "open document"). */
  docs?: number[]
  /** Exact text of a value that a JS number cannot hold (Long / Decimal128), by point. */
  exact?: (string | undefined)[]
}

export interface TimeSeriesShape extends ShapeBase {
  kind: 'timeseries'
  series: TimeSeries[]
  /** Bucket used; null = one point per document. */
  bucket: BucketUnit | null
  sampled: boolean
}

export interface HistogramBin {
  from: number
  to: number
  count: number
}

export interface HistogramShape extends ShapeBase {
  kind: 'histogram'
  bins: HistogramBin[]
  /** The values are dates (ms). */
  time: boolean
}

export interface BarItem {
  label: string
  value: number
  other: boolean
}

export interface BarsShape extends ShapeBase {
  kind: 'bars'
  bars: BarItem[]
}

export interface ScatterSeries {
  name: string
  other: boolean
  /** [x, y, document index]. */
  points: [number, number, number][]
}

export interface ScatterShape extends ShapeBase {
  kind: 'scatter'
  series: ScatterSeries[]
  xTime: boolean
  yTime: boolean
  sampled: boolean
}

export interface HeatmapShape extends ShapeBase {
  kind: 'heatmap'
  /** [hour 0–23, weekday 0 (Monday) – 6, value]; cells without documents are left out. */
  cells: [number, number, number][]
  min: number
  max: number
}

export interface SingleShape extends ShapeBase {
  kind: 'single'
  value: number | null
  /** Exact text when the value is a Long / Decimal128 a JS number cannot hold. */
  exact?: string
}

export type ChartShape =
  TimeSeriesShape | HistogramShape | BarsShape | ScatterShape | HeatmapShape | SingleShape
