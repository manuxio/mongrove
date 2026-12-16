/**
 * Filtering of the current operations list (features/server-status.md, "Current
 * operations"). Pure functions, unit-tested.
 */
import type { CurrentOpEntry } from '@shared/types/server-status'

export interface CurrentOpsFilter {
  /** Only operations running for at least this many seconds (0: all). */
  minSecs: number
  /** A database (`db`: all its collections) or a namespace (`db.collection`: exact). */
  ns: string
  /** Operation type; empty for all. */
  type: string
  /** Free text matched against op id, namespace, client, app, user, plan and description. */
  text: string
}

export const EMPTY_OPS_FILTER: CurrentOpsFilter = { minSecs: 0, ns: '', type: '', text: '' }

/** "Only slower than" thresholds offered (seconds). */
export const MIN_SECS_CHOICES = [0, 1, 5, 30] as const

function matchesNamespace(ns: string, prefix: string): boolean {
  const wanted = prefix.trim()
  if (wanted === '') return true
  // `shop.orders` is one collection; `shop.orders.files` is another one.
  if (wanted.includes('.')) return ns === wanted
  return ns === wanted || ns.startsWith(`${wanted}.`)
}

export function filterOps(
  ops: readonly CurrentOpEntry[],
  filter: CurrentOpsFilter
): CurrentOpEntry[] {
  const text = filter.text.trim().toLowerCase()
  return ops.filter((op) => {
    if (filter.minSecs > 0 && (op.secsRunning ?? 0) < filter.minSecs) return false
    if (!matchesNamespace(op.ns, filter.ns)) return false
    if (filter.type !== '' && op.type !== filter.type) return false
    if (text === '') return true
    return [op.opidText, op.ns, op.client, op.appName, op.user, op.planSummary, op.desc]
      .filter((v): v is string => typeof v === 'string')
      .some((v) => v.toLowerCase().includes(text))
  })
}

/** The operation types present, sorted (for the type filter). */
export function opTypes(ops: readonly CurrentOpEntry[]): string[] {
  return [...new Set(ops.map((op) => op.type).filter((t) => t !== ''))].sort()
}

/** Tone of a plan badge: a collection scan is a warning sign. */
export function planTone(planSummary: string | undefined): 'danger' | 'neutral' {
  return planSummary !== undefined && /\bCOLLSCAN\b/.test(planSummary) ? 'danger' : 'neutral'
}

/** The plan's first word (`IXSCAN { a: 1 }` → `IXSCAN`), for a compact badge. */
export function planLabel(planSummary: string | undefined): string | null {
  if (!planSummary) return null
  return planSummary.trim().split(/[\s{,]/)[0] ?? null
}
