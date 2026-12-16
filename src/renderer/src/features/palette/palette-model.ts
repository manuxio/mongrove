/**
 * Pure model of the command palette (features/command-palette.md): fuzzy matching, prefix
 * filters and ranking into groups. Nothing here touches React, i18n or IPC.
 */

/** Kinds of palette entries, in the order their groups are shown. */
export const PALETTE_KINDS = ['command', 'tab', 'collection', 'history'] as const
export type PaletteKind = (typeof PALETTE_KINDS)[number]

/** Typed as the first character, limits the list to one kind. */
export const PALETTE_PREFIXES: Readonly<Record<string, PaletteKind>> = {
  '>': 'command',
  '#': 'tab',
  '@': 'collection',
  '!': 'history'
}

export interface PaletteItem {
  /** Unique among all items. */
  id: string
  kind: PaletteKind
  /** Main text, matched and highlighted. */
  label: string
  /** Extra searchable text (database, connection…); matches there rank lower. */
  keywords?: string
}

export interface FuzzyMatch {
  score: number
  /** Indices of the matched characters in the text, ascending. */
  indices: number[]
}

const isAlphaNumeric = (char: string): boolean => /[\p{L}\p{N}]/u.test(char)

/** Whether `index` starts a word: start of text, after a separator, or a camelCase hump. */
function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true
  const previous = text.charAt(index - 1)
  const current = text.charAt(index)
  if (!isAlphaNumeric(previous)) return true
  return previous === previous.toLowerCase() && current !== current.toLowerCase()
}

function scoreIndices(text: string, indices: readonly number[]): number {
  let score = 0
  let previous = -2
  for (const index of indices) {
    score += 1
    if (index === previous + 1) score += 2
    if (isWordStart(text, index)) score += 3
    previous = index
  }
  const first = indices[0] ?? 0
  const last = indices[indices.length - 1] ?? 0
  const gaps = last - first + 1 - indices.length
  if (first === 0) score += 2
  // Shorter texts and tighter matches win among equals.
  return score - gaps * 0.2 - first * 0.05 - text.length * 0.01
}

/**
 * Case-insensitive fuzzy match: every character of `query` (whitespace ignored) must
 * appear in `text` in order. A contiguous occurrence wins (preferably at a word start);
 * otherwise characters are taken greedily, preferring word starts. Null when no match.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const needle = query.replace(/\s+/g, '').toLowerCase()
  if (needle === '') return { score: 0, indices: [] }
  const haystack = text.toLowerCase()
  // Lower-casing can change the length of some characters; match on the original then.
  const sameLength = haystack.length === text.length
  const hay = sameLength ? haystack : text

  // Contiguous occurrences: the one at a word start, else the first one.
  let best: number[] | null = null
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) {
    const indices = Array.from({ length: needle.length }, (_, i) => at + i)
    if (!best) best = indices
    if (isWordStart(text, at)) {
      best = indices
      break
    }
  }
  if (best) return { score: scoreIndices(text, best) + needle.length * 2, indices: best }

  // Subsequence: for each character, prefer the next word start where it occurs (as long as
  // the rest of the query still fits after it), else its next occurrence.
  const indices: number[] = []
  let from = 0
  for (let q = 0; q < needle.length; q++) {
    const char = needle.charAt(q)
    const next = hay.indexOf(char, from)
    if (next === -1) return null
    let chosen = next
    if (!isWordStart(text, next)) {
      for (let i = next + 1; i < hay.length; i++) {
        if (hay.charAt(i) === char && isWordStart(text, i) && fits(hay, needle, q + 1, i + 1)) {
          chosen = i
          break
        }
      }
    }
    indices.push(chosen)
    from = chosen + 1
  }
  return { score: scoreIndices(text, indices), indices }
}

/** Whether `needle` from `q` is a subsequence of `hay` from `from`. */
function fits(hay: string, needle: string, q: number, from: number): boolean {
  let at = from
  for (let i = q; i < needle.length; i++) {
    const found = hay.indexOf(needle.charAt(i), at)
    if (found === -1) return false
    at = found + 1
  }
  return true
}

export interface ParsedQuery {
  /** Kind chosen with a prefix, or null for every kind. */
  kind: PaletteKind | null
  /** The search text, trimmed, without the prefix. */
  text: string
}

/** Splits a prefix filter (`>`, `#`, `@`, `!`) from the search text. */
export function parseQuery(input: string): ParsedQuery {
  const trimmed = input.trimStart()
  const kind = PALETTE_PREFIXES[trimmed.charAt(0)]
  if (kind) return { kind, text: trimmed.slice(1).trim() }
  return { kind: null, text: input.trim() }
}

export interface RankedItem<T extends PaletteItem> {
  item: T
  /** Characters of `item.label` to highlight. */
  indices: number[]
}

export interface PaletteGroup<T extends PaletteItem> {
  kind: PaletteKind
  items: RankedItem<T>[]
}

export interface RankOptions {
  /** Most items per group while searching (or with a prefix). */
  limit: number
  /** Most items per group with an empty search and no prefix (default: `limit`). */
  emptyLimits?: Partial<Record<PaletteKind, number>>
}

/** Matches below this share of the label score count for keyword-only matches. */
const KEYWORD_WEIGHT = 0.5

/**
 * Filters and ranks `items` for the palette input: groups in `PALETTE_KINDS` order, empty
 * groups left out. With an empty search the items keep their order (most relevant first,
 * as given); otherwise the best matches come first (ties keep the given order).
 */
export function rankItems<T extends PaletteItem>(
  items: readonly T[],
  input: string,
  options: RankOptions
): PaletteGroup<T>[] {
  const { kind, text } = parseQuery(input)
  const groups: PaletteGroup<T>[] = []
  for (const groupKind of PALETTE_KINDS) {
    if (kind && kind !== groupKind) continue
    const own = items.filter((item) => item.kind === groupKind)
    let ranked: RankedItem<T>[]
    if (text === '') {
      const max = kind ? options.limit : (options.emptyLimits?.[groupKind] ?? options.limit)
      ranked = own.slice(0, max).map((item) => ({ item, indices: [] }))
    } else {
      const scored: { item: T; indices: number[]; score: number; order: number }[] = []
      own.forEach((item, order) => {
        const onLabel = fuzzyMatch(text, item.label)
        if (onLabel) {
          scored.push({ item, indices: onLabel.indices, score: onLabel.score, order })
          return
        }
        const onKeywords = item.keywords ? fuzzyMatch(text, item.keywords) : null
        if (onKeywords) {
          scored.push({ item, indices: [], score: onKeywords.score * KEYWORD_WEIGHT, order })
        }
      })
      scored.sort((a, b) => b.score - a.score || a.order - b.order)
      ranked = scored.slice(0, options.limit).map(({ item, indices }) => ({ item, indices }))
    }
    if (ranked.length > 0) groups.push({ kind: groupKind, items: ranked })
  }
  return groups
}

export interface TextSegment {
  text: string
  match: boolean
}

/** Splits `text` into runs of matched and unmatched characters (for highlighting). */
export function highlightSegments(text: string, indices: readonly number[]): TextSegment[] {
  if (indices.length === 0) return text === '' ? [] : [{ text, match: false }]
  const matched = new Set(indices)
  const segments: TextSegment[] = []
  for (let i = 0; i < text.length; i++) {
    const match = matched.has(i)
    const last = segments[segments.length - 1]
    if (last && last.match === match) last.text += text.charAt(i)
    else segments.push({ text: text.charAt(i), match })
  }
  return segments
}

/** Next active index for ↑ / ↓ (wrapping), or -1 when the list is empty. */
export function moveActive(index: number, step: number, length: number): number {
  if (length === 0) return -1
  if (index < 0) return step > 0 ? 0 : length - 1
  return (((index + step) % length) + length) % length
}
