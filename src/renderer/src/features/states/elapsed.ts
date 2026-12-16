import { formatNumber } from '@shared/i18n/format'

/**
 * A duration in the largest unit that fits (seconds, minutes, hours), formatted with `Intl`
 * ("20 sec", "3 min"): used for "stopped answering … ago" (features/error-states.md).
 */
export function formatElapsed(locale: string, ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  const [value, unit] =
    seconds < 60
      ? [seconds, 'second']
      : seconds < 3600
        ? [Math.floor(seconds / 60), 'minute']
        : [Math.floor(seconds / 3600), 'hour']
  return formatNumber(locale, value, { style: 'unit', unit, unitDisplay: 'short' })
}
