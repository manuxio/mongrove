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

/**
 * Field F2 edits in a row: the active cell's field when the document has it, else the first
 * column (other than `_id`) whose value can be edited in place, else the first column
 * other than `_id` (it opens the document editor). Null when there is none.
 */
export function f2Field(
  document: unknown,
  columns: readonly string[],
  active: string | null,
  inlineEditable: (value: unknown) => boolean
): string | null {
  if (active !== null && fieldValue(document, active).present) return active
  const candidates = columns.filter((field) => field !== '_id')
  const inline = candidates.find((field) => {
    const found = fieldValue(document, field)
    return found.present && inlineEditable(found.value)
  })
  return inline ?? candidates.find((field) => fieldValue(document, field).present) ?? null
}
