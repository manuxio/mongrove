import { unknownFields, type UnknownField } from '@shared/query/completion'
import type { SchemaSample } from '@shared/types/schema-sample'

/** A field of the filter that the sampled documents do not have, with a close match. */
export interface FieldNameHint {
  /** As written in the filter (`customerID`). */
  field: string
  /** The sampled field that is probably meant (`customerId`), or null. */
  suggestion: string | null
  /** The filter text with the suggestion in place of the field, or null. */
  fixedFilter: string | null
}

/** At most this many fields are named under "No documents match". */
export const MAX_FIELD_HINTS = 3

function applyFix(filter: string, unknown: UnknownField): string | null {
  if (unknown.replacement === null) return null
  const { start, end } = unknown.token
  return filter.slice(0, start) + unknown.replacement + filter.slice(end)
}

/**
 * Field names of a filter that returned no documents and that do not appear in the sample of
 * the collection, each with the closest sampled name (features/error-states.md). Built on
 * the unknown-field check of field autocompletion: nothing is reported for an empty or
 * truncated sample. Hints are suggestions only: nothing changes until the user picks one.
 */
export function emptyResultHints(
  filter: string,
  sample: SchemaSample | null | undefined
): FieldNameHint[] {
  return unknownFields(filter, 'filter', sample)
    .slice(0, MAX_FIELD_HINTS)
    .map((unknown) => ({
      field: unknown.path,
      suggestion: unknown.suggestion,
      fixedFilter: applyFix(filter, unknown)
    }))
}
