import { describe, expect, it } from 'vitest'
import { createFormatters, formatBytes, formatDateTime, formatNumber } from './format'

describe('format helpers', () => {
  it('formats numbers per locale', () => {
    expect(formatNumber('en', 1234567.5)).toBe('1,234,567.5')
    expect(formatNumber('it', 1234567.5)).toBe('1.234.567,5')
    expect(formatNumber('en', 12345678901234567890n)).toBe('12,345,678,901,234,567,890')
  })

  it('formats dates per locale', () => {
    const date = new Date(Date.UTC(2026, 0, 15, 13, 5))
    const options: Intl.DateTimeFormatOptions = { dateStyle: 'long', timeZone: 'UTC' }
    expect(formatDateTime('en', date, options)).toBe('January 15, 2026')
    expect(formatDateTime('it', date, options)).toBe('15 gennaio 2026')
    expect(formatDateTime('en', date.getTime(), options)).toBe('January 15, 2026')
  })

  it('formats byte sizes with SI units', () => {
    expect(formatBytes('en', 0)).toBe('0 bytes')
    expect(formatBytes('en', 1)).toBe('1 byte')
    expect(formatBytes('en', 999)).toBe('999 bytes')
    expect(formatBytes('it', 999)).toBe('999 byte')
    expect(formatBytes('en', 1500)).toBe('1.5 kB')
    expect(formatBytes('it', 1500)).toBe('1,5 kB')
    expect(formatBytes('en', 2_000_000_000)).toBe('2 GB')
  })

  it('binds helpers to a locale', () => {
    const f = createFormatters('it')
    expect(f.locale).toBe('it')
    expect(f.formatNumber(1000)).toBe(formatNumber('it', 1000))
    expect(f.formatBytes(1500)).toBe(formatBytes('it', 1500))
  })
})
