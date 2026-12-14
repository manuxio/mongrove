/**
 * Locale-aware formatting for interface text (counts, timestamps, sizes). Always `Intl`,
 * never manual formatting. Document values in data views keep their exact format and must
 * not go through these helpers.
 */

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const

export function formatNumber(
  locale: string,
  value: number | bigint,
  options?: Intl.NumberFormatOptions
): string {
  return new Intl.NumberFormat(locale, options).format(value)
}

export function formatDateTime(
  locale: string,
  value: Date | number,
  options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
): string {
  return new Intl.DateTimeFormat(locale, options).format(value)
}

/** Formats a size in bytes with decimal (SI) units: 1 kB = 1000 bytes. */
export function formatBytes(locale: string, bytes: number): string {
  let value = Math.abs(bytes)
  let unit = 0
  while (value >= 1000 && unit < BYTE_UNITS.length - 1) {
    value /= 1000
    unit++
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: BYTE_UNITS[unit],
    // Short "byte" reads oddly ("999 byte"), so plain bytes use the long form.
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: unit === 0 ? 0 : 1
  }).format(Math.sign(bytes) * value)
}

export interface Formatters {
  locale: string
  formatNumber: (value: number | bigint, options?: Intl.NumberFormatOptions) => string
  formatDateTime: (value: Date | number, options?: Intl.DateTimeFormatOptions) => string
  formatBytes: (bytes: number) => string
}

/** The helpers above bound to one locale. */
export function createFormatters(locale: string): Formatters {
  return {
    locale,
    formatNumber: (value, options) => formatNumber(locale, value, options),
    formatDateTime: (value, options) => formatDateTime(locale, value, options),
    formatBytes: (bytes) => formatBytes(locale, bytes)
  }
}
