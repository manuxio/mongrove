/** Top N categories by count, the rest folded into *Other*. */

export interface CategoryPlan {
  /** Kept categories, by count (descending, then label). */
  top: string[]
  /** True when some documents fall into *Other*. */
  hasOther: boolean
}

/**
 * Picks the `n` most frequent labels. Documents without a label (null) go to *Other*.
 */
export function planCategories(labels: readonly (string | null)[], n: number): CategoryPlan {
  const counts = new Map<string, number>()
  let missing = 0
  for (const label of labels) {
    if (label === null) missing += 1
    else counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || compareLabels(a[0], b[0]))
  return {
    top: sorted.slice(0, n).map(([label]) => label),
    hasOther: missing > 0 || sorted.length > n
  }
}

/** Label order: natural (numbers inside labels compared as numbers). */
export function compareLabels(a: string, b: string): number {
  return (
    a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }) ||
    (a < b ? -1 : a > b ? 1 : 0)
  )
}

/** Every `step`-th item, so that at most `max` remain. */
export function sampleEvery<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items]
  const step = items.length / max
  const out: T[] = []
  for (let i = 0; i < max; i += 1) out.push(items[Math.floor(i * step)] as T)
  return out
}
