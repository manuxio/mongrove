/**
 * Inline rename of a field (features/document-editing.md, *Inline editing*). Pure, so it is
 * unit-tested directly.
 */

/** Why a field cannot be renamed in place, or null when it can. */
export type RenameBlock = 'id' | 'arrayElement' | 'document' | null

/**
 * `_id` cannot be renamed (MongoDB never changes it), array elements have no name, and a
 * document (empty path) is not a field.
 */
export function renameBlock(path: readonly string[], inArray: boolean): RenameBlock {
  if (path.length === 0) return 'document'
  if (path.length === 1 && path[0] === '_id') return 'id'
  return inArray ? 'arrayElement' : null
}
