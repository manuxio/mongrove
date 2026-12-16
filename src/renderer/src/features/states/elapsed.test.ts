import { describe, expect, it } from 'vitest'
import { formatElapsed } from './elapsed'

describe('formatElapsed', () => {
  it('uses the largest unit that fits', () => {
    expect(formatElapsed('en', 20_400)).toBe('20 sec')
    expect(formatElapsed('en', 185_000)).toBe('3 min')
    expect(formatElapsed('en', 2 * 3600_000 + 5)).toBe('2 hr')
  })

  it('never goes below zero (clocks of main and renderer may differ)', () => {
    expect(formatElapsed('en', -5000)).toBe('0 sec')
  })
})
