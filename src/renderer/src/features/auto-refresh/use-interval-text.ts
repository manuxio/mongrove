import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { intervalParts, remainingParts } from './setting'

/** Texts of an interval (`30 s`, `5 min`) and of a time left (rounded up). */
export function useIntervalText(): {
  interval: (ms: number) => string
  remaining: (ms: number) => string
} {
  const { t } = useTranslation('results')
  const interval = useCallback((ms: number) => t('autoRefresh.interval', intervalParts(ms)), [t])
  const remaining = useCallback((ms: number) => t('autoRefresh.interval', remainingParts(ms)), [t])
  return { interval, remaining }
}

/** Time left before the next run of a waiting or paused scheduler, or null. */
export function timeLeft(
  state: { status: string; nextAt: number | null; remainingMs: number | null },
  now: number
): number | null {
  if (state.status === 'waiting' && state.nextAt !== null) return Math.max(0, state.nextAt - now)
  if (state.status === 'paused') return state.remainingMs
  return null
}
