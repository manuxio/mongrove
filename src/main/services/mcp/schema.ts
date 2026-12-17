/**
 * `collection_schema`: field paths and BSON types found in a sample of documents.
 */

export interface SchemaField {
  path: string
  /** BSON type name → number of sampled documents where the path has that type. */
  types: Record<string, number>
  /** Share of sampled documents that have the path (0–1, two decimals). */
  frequency: number
}

const MAX_DEPTH = 8
const MAX_FIELDS = 1000

/** BSON type name of a deserialised value, as MongoDB's `$type` names it. */
export function bsonTypeName(value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'boolean':
      return 'bool'
    case 'number':
      return Number.isInteger(value) && Math.abs(value) <= 2147483647 ? 'int' : 'double'
    case 'bigint':
      return 'long'
    default:
      break
  }
  if (Array.isArray(value)) return 'array'
  if (Object.prototype.toString.call(value) === '[object Date]') return 'date'
  const type = (value as { _bsontype?: unknown })._bsontype
  if (typeof type === 'string') {
    const names: Record<string, string> = {
      ObjectId: 'objectId',
      ObjectID: 'objectId',
      Int32: 'int',
      Double: 'double',
      Long: 'long',
      Decimal128: 'decimal',
      Binary: 'binData',
      BSONRegExp: 'regex',
      Timestamp: 'timestamp',
      MinKey: 'minKey',
      MaxKey: 'maxKey',
      Code: 'javascript',
      DBRef: 'dbPointer',
      BSONSymbol: 'symbol'
    }
    return names[type] ?? type
  }
  if (value instanceof RegExp) return 'regex'
  return 'object'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return bsonTypeName(value) === 'object'
}

/**
 * Field paths, types and frequency, fed one document at a time (so a sample is never held in
 * memory as a whole). Array elements appear under `path[]`.
 */
export class SchemaAccumulator {
  private readonly fields = new Map<string, Map<string, Set<number>>>()
  private count = 0

  /** Documents added so far. */
  get size(): number {
    return this.count
  }

  add(document: unknown): void {
    const index = this.count++
    if (!isPlainObject(document)) return
    for (const [key, value] of Object.entries(document)) this.visit(value, key, index, 1)
  }

  result(): SchemaField[] {
    const total = Math.max(this.count, 1)
    return [...this.fields.entries()]
      .map(([path, types]) => {
        const present = new Set<number>()
        const counts: Record<string, number> = {}
        for (const [type, docs] of types) {
          counts[type] = docs.size
          docs.forEach((doc) => present.add(doc))
        }
        return { path, types: counts, frequency: Math.round((present.size / total) * 100) / 100 }
      })
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  }

  private record(path: string, type: string, doc: number): void {
    if (!this.fields.has(path) && this.fields.size >= MAX_FIELDS) return
    let types = this.fields.get(path)
    if (!types) {
      types = new Map()
      this.fields.set(path, types)
    }
    let docs = types.get(type)
    if (!docs) {
      docs = new Set()
      types.set(type, docs)
    }
    docs.add(doc)
  }

  private visit(value: unknown, path: string, doc: number, depth: number): void {
    this.record(path, bsonTypeName(value), doc)
    if (depth >= MAX_DEPTH) return
    if (isPlainObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        this.visit(item, `${path}.${key}`, doc, depth + 1)
      }
    } else if (Array.isArray(value)) {
      for (const item of value) this.visit(item, `${path}[]`, doc, depth + 1)
    }
  }
}

/** Field paths with their types and frequency. Array elements appear under `path[]`. */
export function analyzeSchema(documents: readonly unknown[]): SchemaField[] {
  const accumulator = new SchemaAccumulator()
  for (const document of documents) accumulator.add(document)
  return accumulator.result()
}
