/**
 * Scatter (features/query-charts.md): X and Y numeric or date fields, optional colour by a
 * category (top 3 + *Other*, so every colour stays distinguishable).
 */
import { planCategories, sampleEvery } from './categories'
import type { ScatterSettings } from './settings'
import { MAX_POINTS, SCATTER_TOP, type ScatterSeries, type ScatterShape } from './shape-types'
import { categoryOf, toNumber, toTime, valueAt } from './values'

interface Axis {
  values: (number | null)[]
  time: boolean
}

/** Values of one axis: numbers, or dates when dates are more frequent (the rest null). */
function axisValues(documents: readonly unknown[], field: string): Axis {
  const raws = documents.map((document) => valueAt(document, field))
  const numbers = raws.map(toNumber)
  const times = raws.map((raw) => toTime(raw))
  const numberCount = numbers.filter((n) => n !== null).length
  const timeCount = times.filter((t) => t !== null).length
  return timeCount > numberCount ? { values: times, time: true } : { values: numbers, time: false }
}

export function shapeScatter(
  documents: readonly unknown[],
  settings: ScatterSettings
): ScatterShape {
  const x = axisValues(documents, settings.x)
  const y = axisValues(documents, settings.y)
  const rows: { x: number; y: number; doc: number; label: string | null }[] = []
  documents.forEach((document, doc) => {
    const xv = x.values[doc]
    const yv = y.values[doc]
    if (xv === null || xv === undefined || yv === null || yv === undefined) return
    const label = settings.colorBy === '' ? '' : categoryOf(valueAt(document, settings.colorBy))
    rows.push({ x: xv, y: yv, doc, label })
  })
  const plan =
    settings.colorBy === ''
      ? { top: [''], hasOther: false }
      : planCategories(
          rows.map((row) => row.label),
          SCATTER_TOP
        )
  const other: ScatterSeries = { name: '', other: true, points: [] }
  const series: ScatterSeries[] = plan.top.map((name) => ({ name, other: false, points: [] }))
  for (const row of rows) {
    const index = row.label === null ? -1 : plan.top.indexOf(row.label)
    const target = index >= 0 ? series[index] : other
    target?.points.push([row.x, row.y, row.doc])
  }
  if (plan.hasOther) series.push(other)
  let sampled = false
  const total = rows.length
  const shaped = series.map((s) => {
    if (total <= MAX_POINTS) return s
    const max = Math.max(1, Math.round((s.points.length / total) * MAX_POINTS))
    const points = sampleEvery(s.points, max)
    if (points.length < s.points.length) sampled = true
    return { ...s, points }
  })
  return {
    kind: 'scatter',
    series: rows.length === 0 ? [] : shaped,
    xTime: x.time,
    yTime: y.time,
    sampled,
    plotted: rows.length,
    skipped: documents.length - rows.length
  }
}
