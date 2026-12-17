import { describe, expect, it } from 'vitest'
import { autoBucket, bucketStart, nextBucket, weekdayHour } from './time-buckets'

const DAY = 86_400_000

describe('autoBucket', () => {
  it('picks the smallest unit with at most 400 buckets', () => {
    expect(autoBucket(0, 3 * 3_600_000)).toBe('minute')
    expect(autoBucket(0, 10 * DAY)).toBe('hour')
    expect(autoBucket(0, 30 * DAY)).toBe('day')
    expect(autoBucket(0, 365 * DAY)).toBe('day')
    expect(autoBucket(0, 5 * 365 * DAY)).toBe('week')
    expect(autoBucket(0, 40 * 365 * DAY)).toBe('month')
  })
})

describe('bucketStart (UTC)', () => {
  const t = Date.UTC(2026, 2, 18, 13, 47, 31, 500) // Wednesday

  it('truncates to minute, hour, day, week (Monday) and month', () => {
    expect(bucketStart(t, 'minute', 'utc')).toBe(Date.UTC(2026, 2, 18, 13, 47))
    expect(bucketStart(t, 'hour', 'utc')).toBe(Date.UTC(2026, 2, 18, 13))
    expect(bucketStart(t, 'day', 'utc')).toBe(Date.UTC(2026, 2, 18))
    expect(bucketStart(t, 'week', 'utc')).toBe(Date.UTC(2026, 2, 16))
    expect(bucketStart(t, 'month', 'utc')).toBe(Date.UTC(2026, 2, 1))
  })

  it('steps to the next bucket', () => {
    expect(nextBucket(Date.UTC(2026, 0, 31), 'day', 'utc')).toBe(Date.UTC(2026, 1, 1))
    expect(nextBucket(Date.UTC(2026, 0, 1), 'month', 'utc')).toBe(Date.UTC(2026, 1, 1))
    expect(nextBucket(Date.UTC(2026, 2, 16), 'week', 'utc')).toBe(Date.UTC(2026, 2, 23))
  })

  it('gives weekday (Monday = 0) and hour', () => {
    expect(weekdayHour(t, 'utc')).toEqual({ day: 2, hour: 13 })
    expect(weekdayHour(Date.UTC(2026, 2, 22, 23), 'utc')).toEqual({ day: 6, hour: 23 })
  })
})

describe('bucketStart (local)', () => {
  it('truncates in the local time zone', () => {
    const t = new Date(2026, 2, 18, 13, 47, 31).getTime()
    expect(bucketStart(t, 'day', 'local')).toBe(new Date(2026, 2, 18).getTime())
    expect(bucketStart(t, 'week', 'local')).toBe(new Date(2026, 2, 16).getTime())
    expect(bucketStart(t, 'month', 'local')).toBe(new Date(2026, 2, 1).getTime())
    expect(weekdayHour(t, 'local')).toEqual({ day: 2, hour: 13 })
  })
})
