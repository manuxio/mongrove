/**
 * The auto-refresh choice saved with a tab (features/auto-refresh.md, *Data and
 * compatibility*): only the interval. Whether it runs is never saved, so auto-refresh is
 * always off after the app starts or a tab is restored.
 */
import { isValidInterval } from './scheduler'

// A type alias (not an interface) so snapshots holding it stay assignable to `JsonValue`.
export type AutoRefreshSetting = { intervalMs: number }

/** The setting from a snapshot (disk, another window): null when missing or invalid. */
export function parseAutoRefreshSetting(value: unknown): AutoRefreshSetting | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const intervalMs = (value as Record<string, unknown>)['intervalMs']
  return isValidInterval(intervalMs) ? { intervalMs } : null
}

/** Preset intervals of the menu. */
export const PRESET_INTERVALS_MS: readonly number[] = [
  5_000,
  10_000,
  30_000,
  60_000,
  5 * 60_000,
  15 * 60_000
]

export type IntervalUnit = 's' | 'min' | 'h'

/** An interval split for display: `90 s`, `5 min`, `2 h`. */
export function intervalParts(ms: number): { value: number; unit: IntervalUnit } {
  const seconds = Math.round(ms / 1000)
  if (seconds % 3600 === 0) return { value: seconds / 3600, unit: 'h' }
  if (seconds % 60 === 0) return { value: seconds / 60, unit: 'min' }
  return { value: seconds, unit: 's' }
}

/** Time left, rounded up: seconds below 2 minutes, then minutes. */
export function remainingParts(ms: number): { value: number; unit: IntervalUnit } {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  if (seconds < 120) return { value: seconds, unit: 's' }
  return { value: Math.ceil(seconds / 60), unit: 'min' }
}
