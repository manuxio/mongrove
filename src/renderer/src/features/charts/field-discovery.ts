/**
 * The fields of the documents a chart read (features/query-charts.md, "Fields"): dotted paths
 * for sub-documents (also inside arrays of sub-documents), the kinds of value seen and how
 * many documents have them. Pure, unit-tested.
 */
import { bsonTypeOf, isPlainObject } from '../results/bson-types'

export type FieldKind = 'number' | 'date' | 'objectId' | 'string' | 'boolean' | 'other'

export interface FieldInfo {
  path: string
  /** Kinds of the values seen (array elements count by their own kind). */
  kinds: FieldKind[]
  /** Documents that have the field (with a value other than null). */
  count: number
  /** True when the field holds an array in at least one document. */
  array: boolean
}

/** Deepest sub-document level explored. */
const MAX_DEPTH = 6
/** Most fields listed (wide documents). */
const MAX_FIELDS = 500

function kindOf(value: unknown): FieldKind | null {
  switch (bsonTypeOf(value)) {
    case 'int32':
    case 'int64':
    case 'double':
    case 'decimal128':
      return 'number'
    case 'date':
      return 'date'
    case 'objectId':
      return 'objectId'
    case 'string':
      return 'string'
    case 'boolean':
      return 'boolean'
    case 'null':
    case 'undefined':
      return null
    default:
      return 'other'
  }
}

interface Accumulator {
  kinds: Set<FieldKind>
  count: number
  array: boolean
}

export function discoverFields(documents: readonly unknown[]): FieldInfo[] {
  const fields = new Map<string, Accumulator>()

  const visit = (
    value: unknown,
    path: string,
    depth: number,
    seen: Set<string>,
    inArray: boolean
  ): void => {
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) visit(item, path, depth, seen, true)
      return
    }
    if (isPlainObject(value)) {
      if (depth >= MAX_DEPTH) return
      for (const [key, child] of Object.entries(value)) {
        visit(child, path === '' ? key : `${path}.${key}`, depth + 1, seen, inArray)
      }
      return
    }
    const kind = kindOf(value)
    if (kind === null || path === '') return
    let entry = fields.get(path)
    if (!entry) {
      if (fields.size >= MAX_FIELDS) return
      entry = { kinds: new Set(), count: 0, array: false }
      fields.set(path, entry)
    }
    entry.kinds.add(kind)
    if (inArray) entry.array = true
    if (!seen.has(path)) {
      seen.add(path)
      entry.count += 1
    }
  }

  for (const document of documents) visit(document, '', 0, new Set(), false)
  return [...fields.entries()]
    .map(([path, entry]) => ({
      path,
      kinds: [...entry.kinds],
      count: entry.count,
      array: entry.array
    }))
    .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path))
}

/** What a field picker asks for. */
export type FieldRole = 'number' | 'time' | 'timeOrObjectId' | 'numberOrTime' | 'category'

/** True when the field has at least one value usable in that role. */
export function fieldSuits(field: FieldInfo, role: FieldRole): boolean {
  const has = (kind: FieldKind): boolean => field.kinds.includes(kind)
  switch (role) {
    case 'number':
      return has('number')
    case 'time':
      return has('date')
    case 'timeOrObjectId':
      return has('date') || has('objectId')
    case 'numberOrTime':
      return has('number') || has('date')
    case 'category':
      return field.kinds.some((kind) => kind !== 'other')
  }
}

export function suitableFields(fields: readonly FieldInfo[], role: FieldRole): FieldInfo[] {
  return fields.filter((field) => fieldSuits(field, role))
}

/** The first suitable field, preferring ones that are not arrays and not `_id` for values. */
export function firstSuitable(
  fields: readonly FieldInfo[],
  role: FieldRole,
  exclude: readonly string[] = []
): string {
  const candidates = suitableFields(fields, role).filter((f) => !exclude.includes(f.path))
  const preferred =
    role === 'timeOrObjectId'
      ? (candidates.find((f) => f.kinds.includes('date') && !f.array) ??
        candidates.find((f) => !f.array))
      : role === 'category'
        ? (candidates.find(
            (f) =>
              f.path !== '_id' && f.kinds.every((kind) => kind === 'string' || kind === 'boolean')
          ) ?? candidates.find((f) => f.path !== '_id' && f.kinds.includes('string')))
        : candidates.find((f) => !f.array && f.path !== '_id')
  return (preferred ?? candidates[0])?.path ?? ''
}
