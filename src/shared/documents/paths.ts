/**
 * Immutable operations on documents by path (features/document-editing.md). A path is a
 * list of field names and array indexes (as strings, like the tree's `TreeRow.path`).
 * Every operation returns a new document and keeps the order of the other fields; BSON
 * values are shared, not cloned.
 *
 * STUB: signatures fixed by the integration; implementation pending.
 */

export type DocumentPath = readonly string[]

/** The value at a path, or undefined when missing. */
export function getAtPath(document: unknown, path: DocumentPath): unknown {
  void document
  void path
  throw new Error('not implemented')
}

/** Sets (or adds at the end of its parent) the value at a path. */
export function setAtPath<T>(document: T, path: DocumentPath, value: unknown): T {
  void path
  void value
  return document
}

/** Removes a field (or array element, renumbering the rest). */
export function removeAtPath<T>(document: T, path: DocumentPath): T {
  void path
  return document
}

/** Renames the last key of a path in place (same position). Fails if the new key exists. */
export function renameAtPath<T>(document: T, path: DocumentPath, newKey: string): T {
  void path
  void newKey
  return document
}

/**
 * Inserts a field after the one at `path` (or an element after it, for arrays). For arrays
 * `key` is ignored.
 */
export function insertAfterPath<T>(
  document: T,
  path: DocumentPath,
  key: string,
  value: unknown
): T {
  void path
  void key
  void value
  return document
}
