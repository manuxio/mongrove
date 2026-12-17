/**
 * Applies a server-side ceiling to a resolved `maxTimeMS` (features/server-mode.md,
 * `MONGROVE_MAX_TIME_MS`): without a ceiling (undefined or 0) the value is kept; with one, "no
 * limit" (0) and anything longer become the ceiling.
 */
export function capMaxTimeMS(maxTimeMS: number, ceiling: number | undefined): number {
  if (ceiling === undefined || ceiling <= 0) return maxTimeMS
  return maxTimeMS > 0 && maxTimeMS < ceiling ? maxTimeMS : ceiling
}
