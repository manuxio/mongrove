/**
 * Single value (features/query-charts.md): the count of documents, or the sum / average /
 * min / max / latest of a numeric field. *Latest* is the value of the first document in the
 * order read (the chart's sort).
 */
import { bsonTypeOf } from '../results/bson-types'
import type { SingleSettings } from './settings'
import type { SingleShape } from './shape-types'
import { exactText, toNumber, valueAt } from './values'

function exactOf(raw: unknown, n: number): string | undefined {
  const type = bsonTypeOf(raw)
  if (type !== 'int64' && type !== 'decimal128') return undefined
  const text = exactText(raw)
  return text === String(n) ? undefined : text
}

export function shapeSingle(documents: readonly unknown[], settings: SingleSettings): SingleShape {
  if (settings.aggregate === 'count') {
    return { kind: 'single', value: documents.length, plotted: documents.length, skipped: 0 }
  }
  const values: { n: number; raw: unknown }[] = []
  for (const document of documents) {
    const raw = valueAt(document, settings.field)
    const n = toNumber(raw)
    if (n !== null) values.push({ n, raw })
  }
  const base = {
    kind: 'single' as const,
    plotted: values.length,
    skipped: documents.length - values.length
  }
  if (values.length === 0) return { ...base, value: null }
  let picked: { n: number; raw: unknown } | undefined
  switch (settings.aggregate) {
    case 'sum':
      return { ...base, value: values.reduce((sum, v) => sum + v.n, 0) }
    case 'avg':
      return { ...base, value: values.reduce((sum, v) => sum + v.n, 0) / values.length }
    case 'min':
      picked = values.reduce((min, v) => (v.n < min.n ? v : min))
      break
    case 'max':
      picked = values.reduce((max, v) => (v.n > max.n ? v : max))
      break
    case 'latest':
      picked = values[0]
      break
  }
  if (!picked) return { ...base, value: null }
  const exact = exactOf(picked.raw, picked.n)
  return { ...base, value: picked.n, ...(exact ? { exact } : {}) }
}
