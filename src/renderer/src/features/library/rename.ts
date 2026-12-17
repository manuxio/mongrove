/**
 * Renaming a saved query or pipeline from its Load dialog (features/saved-queries.md). Names
 * are unique per scope and collection, like when saving: a rename never silently replaces
 * another entry.
 */
import { MAX_SAVED_QUERY_NAME_LENGTH, type SavedQueryScope } from '@shared/types/library'

/** What the rename check needs of a saved query or pipeline. */
export interface NamedEntry {
  id: string
  name: string
  scope: SavedQueryScope
  database: string | null
  collection: string | null
}

export type RenameError = 'required' | 'tooLong' | 'taken'

/** Why `name` cannot be the new name of `entry`, or null when it can (unchanged included). */
export function renameError(
  entry: NamedEntry,
  name: string,
  siblings: readonly NamedEntry[]
): RenameError | null {
  const trimmed = name.trim()
  if (trimmed === '') return 'required'
  if (trimmed.length > MAX_SAVED_QUERY_NAME_LENGTH) return 'tooLong'
  const taken = siblings.some(
    (other) =>
      other.id !== entry.id &&
      other.scope === entry.scope &&
      other.name === trimmed &&
      other.database === entry.database &&
      other.collection === entry.collection
  )
  return taken ? 'taken' : null
}
