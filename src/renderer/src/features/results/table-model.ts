/** Pure helpers for the table view. */
import { isPlainObject } from './bson-types'

/**
 * Columns of the table view: the union of the top-level fields of every document, in the
 * order they are first seen, with `_id` first when present.
 */
export function collectColumns(documents: readonly unknown[]): string[] {
  const seen = new Set<string>()
  for (const document of documents) {
    if (!isPlainObject(document)) continue
    for (const key of Object.keys(document)) seen.add(key)
  }
  if (!seen.has('_id')) return [...seen]
  seen.delete('_id')
  return ['_id', ...seen]
}

/** Value of a top-level field, distinguishing a missing field from an explicit null. */
export function fieldValue(
  document: unknown,
  field: string
): { present: true; value: unknown } | { present: false } {
  if (isPlainObject(document) && Object.prototype.hasOwnProperty.call(document, field)) {
    return { present: true, value: document[field] }
  }
  return { present: false }
}

/** Id of an expandable cell (sub-document or array) in the table view. */
export function cellKey(rowIndex: number, field: string): string {
  return `${rowIndex}:${field}`
}
