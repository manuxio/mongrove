/**
 * Day × hour heatmap (features/query-charts.md): a date (or ObjectId) field; each cell the
 * count, or an aggregate of a numeric field, per weekday (Monday first) and hour.
 */
import { accumulate, aggregateValue, createAccumulator, type Accumulator } from './accumulator'
import type { HeatmapSettings, TimeZoneMode } from './settings'
import type { HeatmapShape } from './shape-types'
import { weekdayHour } from './time-buckets'
import { toNumber, toTime, valueAt } from './values'

export function shapeHeatmap(
  documents: readonly unknown[],
  settings: HeatmapSettings,
  zone: TimeZoneMode
): HeatmapShape {
  const byValue = settings.y !== ''
  const cells = new Map<number, Accumulator>()
  let plotted = 0
  for (const document of documents) {
    const time = toTime(valueAt(document, settings.field), true)
    if (time === null) continue
    const value = byValue ? toNumber(valueAt(document, settings.y)) : null
    if (byValue && value === null) continue
    plotted += 1
    const { day, hour } = weekdayHour(time, zone)
    const key = day * 24 + hour
    let acc = cells.get(key)
    if (!acc) {
      acc = createAccumulator()
      cells.set(key, acc)
    }
    accumulate(acc, value)
  }
  const aggregate = byValue ? settings.aggregate : 'count'
  const out: [number, number, number][] = []
  for (const [key, acc] of [...cells.entries()].sort((a, b) => a[0] - b[0])) {
    const value = aggregateValue(acc, aggregate, byValue)
    if (value !== null) out.push([key % 24, Math.floor(key / 24), value])
  }
  const values = out.map((cell) => cell[2])
  return {
    kind: 'heatmap',
    cells: out,
    min: values.length > 0 ? Math.min(...values) : 0,
    max: values.length > 0 ? Math.max(...values) : 0,
    plotted,
    skipped: documents.length - plotted
  }
}
