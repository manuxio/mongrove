/** Running aggregates of a group of values (a time bucket, a bar, a heatmap cell). */
import type { Aggregate } from './settings'

export interface Accumulator {
  /** Documents in the group. */
  count: number
  /** Numeric values in the group. */
  n: number
  sum: number
  min: number
  max: number
}

export function createAccumulator(): Accumulator {
  return { count: 0, n: 0, sum: 0, min: Infinity, max: -Infinity }
}

/** Adds a document; `value` is its number (null when the group only counts). */
export function accumulate(acc: Accumulator, value: number | null): void {
  acc.count += 1
  if (value === null) return
  acc.n += 1
  acc.sum += value
  if (value < acc.min) acc.min = value
  if (value > acc.max) acc.max = value
}

export function mergeInto(target: Accumulator, source: Accumulator): void {
  target.count += source.count
  target.n += source.n
  target.sum += source.sum
  target.min = Math.min(target.min, source.min)
  target.max = Math.max(target.max, source.max)
}

/**
 * The group's value: `count` counts documents when no value field is chosen (`byValue`
 * false), numeric values otherwise; the others need at least one value (else null).
 */
export function aggregateValue(
  acc: Accumulator,
  aggregate: Aggregate,
  byValue: boolean
): number | null {
  if (!byValue || aggregate === 'count') return byValue ? acc.n : acc.count
  if (acc.n === 0) return null
  switch (aggregate) {
    case 'sum':
      return acc.sum
    case 'avg':
      return acc.sum / acc.n
    case 'min':
      return acc.min
    case 'max':
      return acc.max
  }
}
