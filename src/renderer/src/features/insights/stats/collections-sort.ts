/**
 * Sorting of the collections table of a database statistics view. Pure; unit-tested.
 * Rows without numbers (views, refused statistics) always go last, whatever the direction.
 */
import type { CollectionStatsRow, StorageNumbers } from '@shared/types/stats'

export type CollectionColumn = 'name' | keyof StorageNumbers
export type SortDirection = 'asc' | 'desc'

export interface CollectionSort {
  column: CollectionColumn
  direction: SortDirection
}

/** Default: largest storage first. */
export const DEFAULT_COLLECTION_SORT: CollectionSort = { column: 'storageSize', direction: 'desc' }

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function sortCollections(
  rows: readonly CollectionStatsRow[],
  sort: CollectionSort
): CollectionStatsRow[] {
  const sign = sort.direction === 'asc' ? 1 : -1
  const byName = (a: CollectionStatsRow, b: CollectionStatsRow): number =>
    collator.compare(a.name, b.name)
  if (sort.column === 'name') return [...rows].sort((a, b) => sign * byName(a, b))
  const column = sort.column
  return [...rows].sort((a, b) => {
    const x = a.storage?.[column]
    const y = b.storage?.[column]
    if (x === undefined && y === undefined) return byName(a, b)
    if (x === undefined) return 1
    if (y === undefined) return -1
    return sign * (x - y) || byName(a, b)
  })
}

/** Clicking a header: same column flips the direction; a new column starts descending for numbers. */
export function nextSort(current: CollectionSort, column: CollectionColumn): CollectionSort {
  if (current.column === column) {
    return { column, direction: current.direction === 'asc' ? 'desc' : 'asc' }
  }
  return { column, direction: column === 'name' ? 'asc' : 'desc' }
}
