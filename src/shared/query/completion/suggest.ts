import type { SampledField } from '../../types/schema-sample'
import { OPERATORS } from './operators'
import type { CompletionContext } from './scan'

export interface CompletionItem {
  kind: 'field' | 'operator'
  /** Shown text: the path relative to the scope (`address.city`) or the operator. */
  label: string
  /** Text that replaces the context's range. */
  insertText: string
  /** BSON type names, most frequent first (fields only). */
  types: string[]
  /** Sampled documents that contain the field (fields only). */
  count: number | null
}

/** Default number of suggestions returned at most. */
export const MAX_COMPLETION_ITEMS = 100

const IDENTIFIER = /^[\p{L}_$][\p{L}\p{N}_$]*$/u

/** Text for a key: as is when it is a valid unquoted key, double-quoted otherwise. */
export function keyText(label: string, quote: '"' | "'" | null): string {
  if (quote) return label.replace(/\\/g, '\\\\').split(quote).join(`\\${quote}`)
  return IDENTIFIER.test(label) ? label : JSON.stringify(label)
}

/** 0 = starts with the prefix, 1 = a path segment starts with it, 2 = contains it, -1 = no. */
function matchRank(label: string, prefix: string): number {
  if (prefix === '') return 0
  const lower = label.toLowerCase()
  const wanted = prefix.toLowerCase()
  if (lower.startsWith(wanted)) return 0
  if (lower.split('.').some((segment) => segment.startsWith(wanted))) return 1
  if (lower.includes(wanted)) return 2
  return -1
}

/** Field paths of the sample, relative to the scope base (`address.city` under `address` → `city`). */
export function relativeFields(
  fields: readonly SampledField[],
  base: readonly string[]
): { label: string; field: SampledField }[] {
  const prefix = base.length === 0 ? '' : `${base.join('.')}.`
  const result: { label: string; field: SampledField }[] = []
  for (const field of fields) {
    if (!field.path.startsWith(prefix)) continue
    const label = field.path.slice(prefix.length)
    if (label !== '') result.push({ label, field })
  }
  return result
}

/**
 * Suggestions for a key position: field names of the sample that fit the scope and match
 * what is typed, then operators (only after a `$`, or where no field fits).
 */
export function completionItems(
  fields: readonly SampledField[],
  context: CompletionContext,
  limit = MAX_COMPLETION_ITEMS
): CompletionItem[] {
  const { scope, prefix, quote } = context
  const wantsOperator = prefix.startsWith('$')
  const ranked: { rank: number; depth: number; item: CompletionItem }[] = []

  if (scope.fields && !wantsOperator) {
    for (const { label, field } of relativeFields(fields, scope.base)) {
      const rank = matchRank(label, prefix)
      if (rank < 0) continue
      ranked.push({
        rank,
        depth: label.split('.').length,
        item: {
          kind: 'field',
          label,
          insertText: keyText(label, quote),
          types: field.types.map((t) => t.type),
          count: field.count
        }
      })
    }
  }

  if (scope.operators && (wantsOperator || !scope.fields)) {
    for (const operator of OPERATORS[scope.operators]) {
      const rank = matchRank(operator, prefix)
      if (rank < 0 || rank === 1) continue
      ranked.push({
        rank: rank + 10,
        depth: 0,
        item: {
          kind: 'operator',
          label: operator,
          insertText: keyText(operator, quote),
          types: [],
          count: null
        }
      })
    }
  }

  // Stable sort keeps alphabetical field order and the operators' natural order.
  ranked.sort((a, b) => a.rank - b.rank || a.depth - b.depth)
  return ranked.slice(0, limit).map((entry) => entry.item)
}

/** The text after accepting `item`, and where the caret goes. */
export function applyCompletion(
  text: string,
  context: CompletionContext,
  item: CompletionItem
): { text: string; caret: number } {
  const next = text.slice(0, context.start) + item.insertText + text.slice(context.end)
  return { text: next, caret: context.start + item.insertText.length }
}
