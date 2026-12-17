import type { Document } from 'mongodb'
import {
  SCHEMA_SAMPLE_DEFAULT_SIZE,
  SCHEMA_SAMPLE_MAX_SIZE,
  type SampledField,
  type SchemaSample,
  type SchemaSampleRequest
} from '@shared/types/schema-sample'
import type { ClientProvider } from '../connections/client-provider'
import { toQueryError } from '../query/mongo-errors'

/** Time limit of the `$sample` aggregation. */
export const SCHEMA_SAMPLE_MAX_TIME_MS = 5000
/** Paths kept at most; wide or dynamic-key collections stop here. */
export const SCHEMA_MAX_PATHS = 2000
/** Nesting depth walked at most. */
export const SCHEMA_MAX_DEPTH = 12

const COMMENT = 'mongrove:schema-sample'

/** BSON class name (`_bsontype`) → `$type` alias. */
const BSON_CLASS_TYPES: Record<string, string> = {
  ObjectId: 'objectId',
  ObjectID: 'objectId',
  Int32: 'int',
  Double: 'double',
  Long: 'long',
  Decimal128: 'decimal',
  Binary: 'binData',
  Timestamp: 'timestamp',
  BSONRegExp: 'regex',
  MinKey: 'minKey',
  MaxKey: 'maxKey',
  Code: 'javascript',
  BSONSymbol: 'symbol',
  Symbol: 'symbol',
  DBRef: 'object'
}

/** `$type` alias of a deserialised value (read with `promoteValues: false`). */
export function bsonTypeName(value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (Array.isArray(value)) return 'array'
  if (value instanceof Date) return 'date'
  if (value instanceof RegExp) return 'regex'
  switch (typeof value) {
    case 'string':
      return 'string'
    case 'boolean':
      return 'bool'
    case 'number':
      return Number.isInteger(value) ? 'int' : 'double'
    case 'bigint':
      return 'long'
    case 'object': {
      const bsonType = (value as { _bsontype?: unknown })._bsontype
      if (typeof bsonType === 'string') return BSON_CLASS_TYPES[bsonType] ?? 'object'
      return 'object'
    }
    default:
      return 'object'
  }
}

/** A sub-document (not an array, date, regex or BSON value). */
export function isPlainDocument(value: unknown): value is Document {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  if (value instanceof Date || value instanceof RegExp) return false
  return typeof (value as { _bsontype?: unknown })._bsontype !== 'string'
}

interface PathStats {
  documents: number
  types: Map<string, number>
}

/**
 * Collects field paths and type counts from documents. Arrays are walked through without
 * indexes (`items.sku`), like MongoDB's dotted paths in queries. Values are never kept.
 */
export class FieldCollector {
  private readonly paths = new Map<string, PathStats>()
  private documents = 0
  truncated = false

  add(document: Document): void {
    this.documents += 1
    const seen = new Set<string>()
    this.walkDocument(document, '', 0, seen)
    for (const path of seen) {
      const stats = this.paths.get(path)
      if (stats) stats.documents += 1
    }
  }

  result(): SchemaSample {
    const fields: SampledField[] = [...this.paths.entries()]
      .map(([path, stats]) => ({
        path,
        count: stats.documents,
        types: [...stats.types.entries()]
          .map(([type, count]) => ({ type, count }))
          .sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1))
      }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    return { sampled: this.documents, fields, truncated: this.truncated }
  }

  private walkDocument(document: Document, prefix: string, depth: number, seen: Set<string>): void {
    for (const [key, value] of Object.entries(document)) {
      const path = prefix === '' ? key : `${prefix}.${key}`
      this.record(path, value, depth, seen)
    }
  }

  private record(path: string, value: unknown, depth: number, seen: Set<string>): void {
    let stats = this.paths.get(path)
    if (!stats) {
      if (this.paths.size >= SCHEMA_MAX_PATHS) {
        this.truncated = true
        return
      }
      stats = { documents: 0, types: new Map() }
      this.paths.set(path, stats)
    }
    seen.add(path)
    const type = bsonTypeName(value)
    stats.types.set(type, (stats.types.get(type) ?? 0) + 1)
    if (depth + 1 >= SCHEMA_MAX_DEPTH) return
    if (isPlainDocument(value)) {
      this.walkDocument(value, path, depth + 1, seen)
    } else if (Array.isArray(value)) {
      for (const element of value) {
        // Elements that are documents contribute their fields; scalars only the array type.
        if (isPlainDocument(element)) this.walkDocument(element, path, depth + 1, seen)
      }
    }
  }
}

function clampSampleSize(size: number | undefined): number {
  if (size === undefined || !Number.isFinite(size)) return SCHEMA_SAMPLE_DEFAULT_SIZE
  return Math.min(SCHEMA_SAMPLE_MAX_SIZE, Math.max(1, Math.floor(size)))
}

/**
 * Reads a random sample of a collection (or view) with `$sample` and returns its field paths
 * with type names and counts (PROJECT.md §18). Read-only, time-limited.
 */
export class SchemaService {
  constructor(private readonly provider: ClientProvider) {}

  async sample(request: SchemaSampleRequest): Promise<SchemaSample> {
    const client = this.provider.getClient(request.connectionId)
    const config = this.provider.getConfig(request.connectionId)
    const size = clampSampleSize(request.sampleSize)
    const collector = new FieldCollector()
    try {
      const cursor = client
        .db(request.database)
        .collection(request.collection)
        .aggregate([{ $sample: { size } }], {
          maxTimeMS: SCHEMA_SAMPLE_MAX_TIME_MS,
          comment: COMMENT,
          readPreference: config.readPreference,
          // Exact types: Int32 vs Double vs Long, regexes as BSONRegExp.
          promoteValues: false,
          promoteLongs: false,
          bsonRegExp: true
        })
      for await (const document of cursor) collector.add(document)
    } catch (error) {
      throw toQueryError(error)
    }
    return collector.result()
  }
}
