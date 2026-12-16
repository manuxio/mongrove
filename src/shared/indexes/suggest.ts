/**
 * Index suggestion for queries that do a COLLSCAN (features/index-suggestions.md). Builds a
 * compound index from the shape of a filter and a sort with the Equality → Sort → Range
 * rule. Pure functions: no I/O, no BSON classes needed (values are only inspected).
 */
import { formatShellValue } from '../query/shell-format'

type Doc = Record<string, unknown>

/** The parts of a query an index can serve. */
export interface QueryShape {
  filter?: Doc
  sort?: Doc
}

export interface IndexKeyField {
  field: string
  direction: 1 | -1
}

/**
 * Why no index is proposed:
 * - `noFields`: nothing to index (empty filter and no sort);
 * - `or`: a `$or` with several branches needs one index per branch;
 * - `unsupported`: `$text` or geo operators need a special index type;
 * - `idOnly`: the only field is `_id`, which is always indexed;
 * - `covered`: an existing index already starts with the proposed keys.
 */
export type NoSuggestionReason = 'noFields' | 'or' | 'unsupported' | 'idOnly' | 'covered'

export type IndexSuggestion =
  | {
      ok: true
      keys: IndexKeyField[]
      equality: string[]
      sort: string[]
      range: string[]
    }
  | { ok: false; reason: NoSuggestionReason }

/** Most fields in a compound index (MongoDB limit). */
export const MAX_INDEX_FIELDS = 32

const RANGE_OPERATORS = new Set([
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$ne',
  '$nin',
  '$exists',
  '$regex',
  '$options',
  '$type',
  '$mod',
  '$size',
  '$not',
  '$bitsAllSet',
  '$bitsAnySet',
  '$bitsAllClear',
  '$bitsAnyClear'
])
const EQUALITY_OPERATORS = new Set(['$eq', '$in', '$all', '$elemMatch'])
const GEO_OPERATORS = new Set(['$near', '$nearSphere', '$geoWithin', '$geoIntersects', '$within'])

function isDoc(value: unknown): value is Doc {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  if (value instanceof Date || value instanceof RegExp) return false
  // BSON values (ObjectId, Int32, Decimal128, BSONRegExp…) are values, not documents.
  return !('_bsontype' in value)
}

function isRegex(value: unknown): boolean {
  if (value instanceof RegExp) return true
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { _bsontype?: unknown })._bsontype === 'BSONRegExp'
  )
}

/** A number from a JS number or a BSON numeric wrapper; undefined otherwise. */
export function numericValue(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'bigint') return Number(value)
  if (typeof value !== 'object' || value === null) return undefined
  const bson = value as { _bsontype?: unknown; value?: unknown; toNumber?: () => number }
  switch (bson._bsontype) {
    case 'Int32':
    case 'Double':
      return typeof bson.value === 'number' ? bson.value : undefined
    case 'Long':
      return typeof bson.toNumber === 'function' ? bson.toNumber() : undefined
    case 'Decimal128': {
      const n = Number((value as { toString(): string }).toString())
      return Number.isFinite(n) ? n : undefined
    }
    default:
      return undefined
  }
}

type Kind = 'equality' | 'range'

interface Analysis {
  fields: Map<string, Kind>
  problem?: 'or' | 'unsupported'
}

function note(analysis: Analysis, field: string, kind: Kind): void {
  // Equality wins: `{ a: 1, a: { $gt: 0 } }` can still seek on a.
  if (analysis.fields.get(field) !== 'equality') analysis.fields.set(field, kind)
}

function classifyValue(value: unknown): Kind | 'unsupported' {
  if (isRegex(value)) return 'range'
  if (!isDoc(value)) return 'equality'
  const keys = Object.keys(value)
  // A plain sub-document is an exact match on the whole field.
  if (keys.length === 0 || !keys.every((k) => k.startsWith('$'))) return 'equality'
  if (keys.some((k) => GEO_OPERATORS.has(k))) return 'unsupported'
  if (keys.some((k) => EQUALITY_OPERATORS.has(k))) return 'equality'
  if (keys.some((k) => RANGE_OPERATORS.has(k))) return 'range'
  return 'range'
}

function analyse(filter: Doc, analysis: Analysis): void {
  for (const [key, value] of Object.entries(filter)) {
    if (key === '$and') {
      if (Array.isArray(value)) for (const part of value) if (isDoc(part)) analyse(part, analysis)
    } else if (key === '$or') {
      const branches = Array.isArray(value) ? value.filter(isDoc) : []
      if (branches.length === 1 && branches[0]) analyse(branches[0], analysis)
      else if (branches.length > 1) analysis.problem ??= 'or'
    } else if (key === '$text') {
      analysis.problem = 'unsupported'
    } else if (key.startsWith('$')) {
      // $expr, $where, $comment, $nor, $jsonSchema: an ordinary index cannot help.
      continue
    } else {
      const kind = classifyValue(value)
      if (kind === 'unsupported') analysis.problem = 'unsupported'
      else note(analysis, key, kind)
    }
  }
}

function sortFields(sort: Doc | undefined): IndexKeyField[] {
  if (!sort) return []
  const fields: IndexKeyField[] = []
  for (const [field, value] of Object.entries(sort)) {
    if (field.startsWith('$')) continue
    const n = numericValue(value)
    // `{ score: { $meta: "textScore" } }` and other non-numeric sorts are not index keys.
    if (n === undefined || n === 0) continue
    fields.push({ field, direction: n < 0 ? -1 : 1 })
  }
  return fields
}

/** The fields and directions of an index key document, in order. */
export function indexKeyFields(key: unknown): IndexKeyField[] {
  if (!isDoc(key)) return []
  return Object.entries(key).map(([field, value]) => ({
    field,
    direction: (numericValue(value) ?? 1) < 0 ? -1 : 1
  }))
}

/** True when `index` starts with `keys` (same directions, or all of them reversed). */
function startsWith(index: IndexKeyField[], keys: IndexKeyField[]): boolean {
  if (index.length < keys.length) return false
  const same = keys.every(
    (k, i) => index[i]?.field === k.field && index[i]?.direction === k.direction
  )
  const reversed = keys.every(
    (k, i) => index[i]?.field === k.field && index[i]?.direction === -k.direction
  )
  return same || reversed
}

/**
 * Proposes an index for `shape`: equality fields first (in the order written), then the
 * sort fields (with their directions), then the range fields. `existingKeys` are key
 * documents of the collection's indexes: when one already starts with the proposal, the
 * reason is `covered`.
 */
export function suggestIndex(
  shape: QueryShape,
  existingKeys: readonly unknown[] = []
): IndexSuggestion {
  const analysis: Analysis = { fields: new Map() }
  if (shape.filter) analyse(shape.filter, analysis)
  if (analysis.problem) return { ok: false, reason: analysis.problem }

  const equality = [...analysis.fields].filter(([, k]) => k === 'equality').map(([f]) => f)
  const sorts = sortFields(shape.sort).filter((s) => !equality.includes(s.field))
  const sort = sorts.map((s) => s.field)
  const range = [...analysis.fields]
    .filter(([f, k]) => k === 'range' && !sort.includes(f))
    .map(([f]) => f)

  const keys: IndexKeyField[] = [
    ...equality.map((field): IndexKeyField => ({ field, direction: 1 })),
    ...sorts,
    ...range.map((field): IndexKeyField => ({ field, direction: 1 }))
  ].slice(0, MAX_INDEX_FIELDS)

  if (keys.length === 0) return { ok: false, reason: 'noFields' }
  if (keys.length === 1 && keys[0]?.field === '_id') return { ok: false, reason: 'idOnly' }
  if (existingKeys.some((key) => startsWith(indexKeyFields(key), keys))) {
    return { ok: false, reason: 'covered' }
  }
  return { ok: true, keys, equality, sort, range }
}

/** The key document in shell syntax, e.g. `{ status: 1, createdAt: -1 }`. */
export function formatIndexKeys(keys: readonly IndexKeyField[]): string {
  const doc: Doc = {}
  for (const { field, direction } of keys) doc[field] = direction
  return formatShellValue(doc)
}

/**
 * The filter and sort of the leading `$match` / `$sort` stages of a pipeline: the part
 * the query planner can serve with an index.
 */
export function queryShapeFromPipeline(pipeline: readonly unknown[]): QueryShape {
  const filters: Doc[] = []
  let sort: Doc | undefined
  for (const stage of pipeline) {
    if (!isDoc(stage)) break
    const [name, body] = Object.entries(stage)[0] ?? []
    if (name === '$match' && isDoc(body)) {
      // A $match after the $sort still narrows the same documents.
      filters.push(body)
    } else if (name === '$sort' && isDoc(body)) {
      sort ??= body
    } else break
  }
  const filter = filters.length <= 1 ? filters[0] : { $and: filters }
  return { ...(filter ? { filter } : {}), ...(sort ? { sort } : {}) }
}

function firstDoc(value: unknown): Doc | undefined {
  return Array.isArray(value) && isDoc(value[0]) ? value[0] : undefined
}

/**
 * The query shape of a server command as found in `system.profile` and `$currentOp`
 * (find, aggregate, count, distinct, findAndModify, update, delete, explain), with the
 * collection it names. Null for commands without a query.
 */
export function queryShapeFromCommand(
  command: unknown
): { shape: QueryShape; collection?: string } | null {
  if (!isDoc(command)) return null
  if (isDoc(command.explain)) return queryShapeFromCommand(command.explain)
  const named = (key: string): string | undefined =>
    typeof command[key] === 'string' ? command[key] : undefined
  const withFilter = (filter: unknown, sort?: unknown): QueryShape => ({
    ...(isDoc(filter) ? { filter } : {}),
    ...(isDoc(sort) ? { sort } : {})
  })
  if ('find' in command) {
    return { shape: withFilter(command.filter, command.sort), collection: named('find') }
  }
  if ('aggregate' in command) {
    const pipeline = Array.isArray(command.pipeline) ? command.pipeline : []
    return { shape: queryShapeFromPipeline(pipeline), collection: named('aggregate') }
  }
  if ('count' in command) return { shape: withFilter(command.query), collection: named('count') }
  if ('distinct' in command) {
    return { shape: withFilter(command.query), collection: named('distinct') }
  }
  for (const key of ['findAndModify', 'findandmodify']) {
    if (key in command) {
      return { shape: withFilter(command.query, command.sort), collection: named(key) }
    }
  }
  if ('update' in command) {
    return { shape: withFilter(firstDoc(command.updates)?.q), collection: named('update') }
  }
  if ('delete' in command) {
    return { shape: withFilter(firstDoc(command.deletes)?.q), collection: named('delete') }
  }
  // Profile entries of single updates / deletes: `{ q: …, u: … }`.
  if (isDoc(command.q)) return { shape: withFilter(command.q) }
  return null
}

/** Database and collection of a namespace `db.collection` (the collection may hold dots). */
export function splitNamespace(ns: string): { database: string; collection: string } | null {
  const dot = ns.indexOf('.')
  if (dot <= 0 || dot === ns.length - 1) return null
  return { database: ns.slice(0, dot), collection: ns.slice(dot + 1) }
}

/** True when a plan summary (`COLLSCAN`, `IXSCAN { a: 1 }, COLLSCAN`…) has a collection scan. */
export function isCollectionScanPlan(planSummary: string | undefined): boolean {
  return planSummary !== undefined && /\bCOLLSCAN\b/.test(planSummary)
}
