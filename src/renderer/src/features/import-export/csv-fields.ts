import type { SampledField } from '@shared/types/schema-sample'

export interface CsvFieldOption {
  path: string
  /** The most frequent BSON type seen (shown next to arrays and sub-documents). */
  type: string
}

/**
 * The CSV columns offered for a sampled collection: with `flatten`, every leaf path (sub-
 * documents become dotted columns; arrays stay one cell, so paths inside arrays are left
 * out); without it, the top-level fields. `_id` comes first, then the sample's order.
 */
export function csvFieldsFromSample(
  fields: readonly SampledField[],
  flatten: boolean
): CsvFieldOption[] {
  const arrays = new Set(
    fields.filter((f) => f.types.some((type) => type.type === 'array')).map((f) => f.path)
  )
  const insideArray = (path: string): boolean => {
    const parts = path.split('.')
    for (let i = 1; i < parts.length; i++) {
      if (arrays.has(parts.slice(0, i).join('.'))) return true
    }
    return false
  }
  const result: CsvFieldOption[] = []
  for (const field of fields) {
    const type = field.types[0]?.type ?? ''
    if (!flatten) {
      if (field.path.includes('.')) continue
    } else {
      if (insideArray(field.path)) continue
      // A path that is only ever a sub-document is split into its children.
      if (field.types.every((t) => t.type === 'object')) continue
    }
    result.push({ path: field.path, type })
  }
  result.sort((a, b) => (a.path === '_id' ? -1 : b.path === '_id' ? 1 : 0))
  return result
}
