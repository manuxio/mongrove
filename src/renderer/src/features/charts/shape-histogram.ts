/**
 * Histogram (features/query-charts.md): a numeric or date field; bins *Auto*
 * (Freedman–Diaconis, clamped to 5–100) or a chosen number.
 */
import type { HistogramSettings } from './settings'
import { MAX_HISTOGRAM_BINS } from './settings'
import type { HistogramBin, HistogramShape } from './shape-types'
import { toNumber, toTime, valueAt } from './values'

const MIN_AUTO_BINS = 5

function quantile(sorted: readonly number[], q: number): number {
  const position = (sorted.length - 1) * q
  const below = Math.floor(position)
  const above = Math.ceil(position)
  const low = sorted[below] as number
  const high = sorted[above] as number
  return low + (high - low) * (position - below)
}

/** Freedman–Diaconis bin count, clamped to 5–100 (Sturges when the IQR is 0). */
export function autoBinCount(sorted: readonly number[]): number {
  const n = sorted.length
  if (n < 2) return 1
  const min = sorted[0] as number
  const max = sorted[n - 1] as number
  if (max === min) return 1
  const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25)
  const raw =
    iqr > 0 ? Math.ceil((max - min) / (2 * iqr * Math.cbrt(1 / n))) : Math.ceil(Math.log2(n)) + 1
  return Math.min(MAX_HISTOGRAM_BINS, Math.max(MIN_AUTO_BINS, raw))
}

export function shapeHistogram(
  documents: readonly unknown[],
  settings: HistogramSettings
): HistogramShape {
  const numbers: number[] = []
  const times: number[] = []
  for (const document of documents) {
    const raw = valueAt(document, settings.field)
    const n = toNumber(raw)
    if (n !== null) {
      numbers.push(n)
      continue
    }
    const t = toTime(raw)
    if (t !== null) times.push(t)
  }
  // One kind per histogram: the more frequent one; the other values are skipped.
  const time = times.length > numbers.length
  const values = (time ? times : numbers).sort((a, b) => a - b)
  const base = {
    kind: 'histogram' as const,
    time,
    plotted: values.length,
    skipped: documents.length - values.length
  }
  if (values.length === 0) return { ...base, bins: [] }
  const min = values[0] as number
  const max = values[values.length - 1] as number
  const count =
    settings.bins > 0 ? Math.min(settings.bins, MAX_HISTOGRAM_BINS) : autoBinCount(values)
  if (max === min) return { ...base, bins: [{ from: min, to: max, count: values.length }] }
  const width = (max - min) / count
  const bins: HistogramBin[] = Array.from({ length: count }, (_, i) => ({
    from: min + i * width,
    to: i === count - 1 ? max : min + (i + 1) * width,
    count: 0
  }))
  for (const value of values) {
    const index = Math.min(count - 1, Math.floor((value - min) / width))
    ;(bins[index] as HistogramBin).count += 1
  }
  return { ...base, bins }
}
