/**
 * Text of copied documents and values (features/document-editing.md, *Copy*).
 *
 * STUB: signatures fixed by the integration; implementation pending.
 */
import type { CopyFormat } from '../types/documents'

/** One value in a format: shell syntax, Extended JSON relaxed or canonical (indented). */
export function formatValue(value: unknown, format: CopyFormat): string {
  void value
  void format
  throw new Error('not implemented')
}

/** Several documents separated by a blank line. */
export function formatDocuments(documents: readonly unknown[], format: CopyFormat): string {
  void documents
  void format
  throw new Error('not implemented')
}

/** Documents as one JSON array (shell syntax stays shell syntax inside `[ … ]`). */
export function formatDocumentArray(documents: readonly unknown[], format: CopyFormat): string {
  void documents
  void format
  throw new Error('not implemented')
}

/** Dotted path of a field, e.g. `caller.number`, `legs.0.duration`. */
export function fieldPathText(path: readonly string[]): string {
  return path.join('.')
}
