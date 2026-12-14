/** Parses a port/number text field: '' or non-digits give NaN (reported by validation). */
export function parsePort(text: string): number {
  const trimmed = text.trim()
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
}
