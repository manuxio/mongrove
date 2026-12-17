/**
 * Time buckets of the time series (features/query-charts.md): minute, hour, day, week (from
 * Monday) and month, computed in the local time zone or in UTC. *Auto* picks the smallest
 * unit that gives at most 400 buckets (so 20–400 for any span longer than 20 minutes).
 */
import type { TimeZoneMode } from './settings'

export const BUCKET_UNITS = ['minute', 'hour', 'day', 'week', 'month'] as const
export type BucketUnit = (typeof BUCKET_UNITS)[number]

const APPROX_MS: Record<BucketUnit, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_629_746_000
}

export const MAX_AUTO_BUCKETS = 400

export function autoBucket(min: number, max: number): BucketUnit {
  const span = Math.max(0, max - min)
  return BUCKET_UNITS.find((unit) => span / APPROX_MS[unit] <= MAX_AUTO_BUCKETS) ?? 'month'
}

/** Start (ms) of the bucket that contains `time`. */
export function bucketStart(time: number, unit: BucketUnit, zone: TimeZoneMode): number {
  const d = new Date(time)
  const utc = zone === 'utc'
  switch (unit) {
    case 'minute':
      if (utc) d.setUTCSeconds(0, 0)
      else d.setSeconds(0, 0)
      break
    case 'hour':
      if (utc) d.setUTCMinutes(0, 0, 0)
      else d.setMinutes(0, 0, 0)
      break
    case 'day':
      if (utc) d.setUTCHours(0, 0, 0, 0)
      else d.setHours(0, 0, 0, 0)
      break
    case 'week': {
      if (utc) {
        d.setUTCHours(0, 0, 0, 0)
        d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
      } else {
        d.setHours(0, 0, 0, 0)
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
      }
      break
    }
    case 'month':
      if (utc) {
        d.setUTCHours(0, 0, 0, 0)
        d.setUTCDate(1)
      } else {
        d.setHours(0, 0, 0, 0)
        d.setDate(1)
      }
      break
  }
  return d.getTime()
}

/** Start of the bucket after the one starting at `start`. */
export function nextBucket(start: number, unit: BucketUnit, zone: TimeZoneMode): number {
  const d = new Date(start)
  const utc = zone === 'utc'
  switch (unit) {
    case 'minute':
      return start + 60_000
    case 'hour':
      // Local hours can be shorter or longer around DST changes: re-align.
      return bucketStart(start + 3_600_000 + 1_000, unit, zone)
    case 'day':
      if (utc) d.setUTCDate(d.getUTCDate() + 1)
      else d.setDate(d.getDate() + 1)
      return d.getTime()
    case 'week':
      if (utc) d.setUTCDate(d.getUTCDate() + 7)
      else d.setDate(d.getDate() + 7)
      return d.getTime()
    case 'month':
      if (utc) d.setUTCMonth(d.getUTCMonth() + 1)
      else d.setMonth(d.getMonth() + 1)
      return d.getTime()
  }
}

/** Weekday (0 = Monday … 6 = Sunday) and hour of a time in the zone. */
export function weekdayHour(time: number, zone: TimeZoneMode): { day: number; hour: number } {
  const d = new Date(time)
  return zone === 'utc'
    ? { day: (d.getUTCDay() + 6) % 7, hour: d.getUTCHours() }
    : { day: (d.getDay() + 6) % 7, hour: d.getHours() }
}
