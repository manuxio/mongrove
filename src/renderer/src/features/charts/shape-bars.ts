/**
 * Bars (features/query-charts.md): a category field (every element of an array counts), Y
 * the count or an aggregate of a numeric field, top N + *Other*, sorted by value or label.
 */
import {
  accumulate,
  aggregateValue,
  createAccumulator,
  mergeInto,
  type Accumulator
} from './accumulator'
import { compareLabels } from './categories'
import type { BarsSettings } from './settings'
import type { BarItem, BarsShape } from './shape-types'
import { categoryOf, toNumber, valueAt, valuesAt } from './values'

export function shapeBars(documents: readonly unknown[], settings: BarsSettings): BarsShape {
  const byValue = settings.y !== ''
  const groups = new Map<string, Accumulator>()
  let plotted = 0
  for (const document of documents) {
    const value = byValue ? toNumber(valueAt(document, settings.y)) : null
    if (byValue && value === null) continue
    const labels = valuesAt(document, settings.category)
      .map(categoryOf)
      .filter((label): label is string => label !== null)
    if (labels.length === 0) continue
    plotted += 1
    for (const label of labels) {
      let acc = groups.get(label)
      if (!acc) {
        acc = createAccumulator()
        groups.set(label, acc)
      }
      accumulate(acc, value)
    }
  }
  const aggregate = byValue ? settings.aggregate : 'count'
  const ranked = [...groups.entries()]
    .map(([label, acc]) => ({ label, acc, value: aggregateValue(acc, aggregate, byValue) ?? 0 }))
    .sort((a, b) => b.value - a.value || compareLabels(a.label, b.label))
  const top = ranked.slice(0, settings.topN)
  const rest = ranked.slice(settings.topN)
  if (settings.sortBy === 'label') top.sort((a, b) => compareLabels(a.label, b.label))
  const bars: BarItem[] = top.map(({ label, value }) => ({ label, value, other: false }))
  if (rest.length > 0) {
    const other = createAccumulator()
    for (const item of rest) mergeInto(other, item.acc)
    bars.push({ label: '', value: aggregateValue(other, aggregate, byValue) ?? 0, other: true })
  }
  return { kind: 'bars', bars, plotted, skipped: documents.length - plotted }
}
