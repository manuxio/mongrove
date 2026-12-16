import type { SchemaSample } from '../../types/schema-sample'
import { scanKeys, type CompletionFieldKind, type KeyToken } from './scan'
import { keyText } from './suggest'

/** A field used in the text that the sample does not contain. */
export interface UnknownField {
  /** Full dotted path as written (`customerID`, `address.zipcode`). */
  path: string
  /** Key token in the text. */
  token: KeyToken
  /** Closest sampled field (full path), or null. */
  suggestion: string | null
  /** Text that replaces the token to use the suggestion (keeps the token's quotes). */
  replacement: string | null
}

/** Array indexes (`items.0`) and positional operators (`items.$`) are not field names. */
function normalise(path: readonly string[]): string[] {
  return path.filter((segment) => !/^\d+$/.test(segment) && !segment.startsWith('$'))
}

/**
 * Optimal string alignment distance (Levenshtein plus adjacent transpositions), stopping
 * early once it exceeds `max`.
 */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const rows: number[][] = []
  for (let i = 0; i <= a.length; i++) rows.push([i])
  for (let j = 1; j <= b.length; j++) (rows[0] as number[])[j] = j
  for (let i = 1; i <= a.length; i++) {
    const row = rows[i] as number[]
    const previous = rows[i - 1] as number[]
    let rowMin = Infinity
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let value = Math.min(
        (previous[j] as number) + 1,
        (row[j - 1] as number) + 1,
        (previous[j - 1] as number) + cost
      )
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, ((rows[i - 2] as number[])[j - 2] as number) + 1)
      }
      row[j] = value
      rowMin = Math.min(rowMin, value)
    }
    if (rowMin > max) return max + 1
  }
  return (rows[a.length] as number[])[b.length] as number
}

/** Largest edit distance still worth a "did you mean". */
function maxDistance(length: number): number {
  return length <= 4 ? 1 : length <= 10 ? 2 : 3
}

/**
 * Closest of `candidates` to `written`: same name ignoring case first, then the smallest
 * edit distance within a limit that grows with the length.
 */
export function closestName(written: string, candidates: readonly string[]): string | null {
  const lower = written.toLowerCase()
  const sameCase = candidates.find((c) => c.toLowerCase() === lower)
  if (sameCase !== undefined) return sameCase
  const max = maxDistance(written.length)
  let best: string | null = null
  let bestDistance = max + 1
  for (const candidate of candidates) {
    const distance = editDistance(lower, candidate.toLowerCase(), max)
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

/**
 * Fields used in the text that do not appear in the sample, each with the closest sampled
 * field. Nothing is reported for an empty or truncated sample (it would only guess). One
 * entry per distinct path, in text order.
 */
export function unknownFields(
  text: string,
  kind: CompletionFieldKind,
  sample: SchemaSample | null | undefined
): UnknownField[] {
  if (!sample || sample.sampled === 0 || sample.truncated) return []
  const known = new Set(sample.fields.map((f) => f.path))
  const reported = new Set<string>()
  const result: UnknownField[] = []
  for (const token of scanKeys(text, kind)) {
    const path = normalise(token.path)
    if (path.length === 0) continue
    const dotted = path.join('.')
    if (known.has(dotted) || reported.has(dotted)) continue
    reported.add(dotted)

    // Candidates share the token's scope, so the fix only rewrites the key itself.
    const keySegments = normalise(token.key.split('.'))
    const base = path.slice(0, path.length - keySegments.length).join('.')
    const basePrefix = base === '' ? '' : `${base}.`
    const relative = sample.fields
      .filter((f) => f.path.startsWith(basePrefix))
      .map((f) => f.path.slice(basePrefix.length))
    const closest =
      keySegments.length === token.key.split('.').length
        ? closestName(keySegments.join('.'), relative)
        : null
    result.push({
      path: token.path.join('.'),
      token,
      suggestion: closest === null ? null : basePrefix + closest,
      replacement:
        closest === null
          ? null
          : token.quote
            ? `${token.quote}${keyText(closest, token.quote)}${token.quote}`
            : keyText(closest, null)
    })
  }
  return result
}
