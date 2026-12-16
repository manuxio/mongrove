/**
 * Where an index suggestion of an operation or a profile entry applies
 * (features/index-suggestions.md): its collection and query shape. Pure, unit-tested.
 */
import { queryShapeFromCommand, splitNamespace, type QueryShape } from '@shared/indexes/suggest'
import type { CollectionRef } from '@shared/types/explorer'

export interface SuggestionTarget {
  target: CollectionRef
  shape: QueryShape
}

/**
 * The collection and query shape of a command run on `ns`. The command's own collection
 * wins (`ns` is `db.$cmd` for some commands); null for commands without a query and for
 * system collections.
 */
export function suggestionTarget(
  connectionId: string,
  ns: string,
  command: unknown
): SuggestionTarget | null {
  const split = splitNamespace(ns)
  const read = queryShapeFromCommand(command)
  if (!split || !read) return null
  const collection = read.collection ?? split.collection
  if (collection.startsWith('system.') || collection.startsWith('$cmd')) return null
  return {
    target: { connectionId, database: split.database, collection },
    shape: read.shape
  }
}
