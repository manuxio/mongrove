/**
 * Database and collection statistics (features/database-statistics.md). Only metadata
 * commands: `dbStats`, `$collStats` storage statistics, `listCollections` and `listIndexes`;
 * never a document count or a collection scan.
 */
import type { EjsonPayload } from '../bson-serialize'
import type { CollectionType } from './explorer'

/** Most collections whose storage statistics a database view reads (one `$collStats` each). */
export const MAX_STATS_COLLECTIONS = 500

/**
 * A part of a view that could not be read (usually missing privileges): an i18n error code
 * (`errors:query.notAuthorized`, `errors:query.server`…) and the server message.
 */
export interface StatsSectionError {
  code: string
  message: string
}

/** Database totals from `dbStats` (bytes and counts, as numbers: these are measurements). */
export interface DatabaseSummary {
  dataSize: number
  storageSize: number
  indexSize: number
  /** Storage plus indexes (MongoDB 4.4+). */
  totalSize?: number
  objects: number
  collections: number
  views: number
  indexes: number
  avgObjSize: number
}

/** Storage numbers of one collection (`$collStats` storage stats, summed over shards). */
export interface StorageNumbers {
  /** Documents, from the collection metadata (estimated, not counted). */
  count: number
  /** Uncompressed data size. */
  size: number
  storageSize: number
  /** Space allocated to the collection that can be reused (MongoDB 4.4+, WiredTiger). */
  freeStorageSize?: number
  avgObjSize: number
  nindexes: number
  totalIndexSize: number
}

/** One row of the collections table of a database view. */
export interface CollectionStatsRow {
  name: string
  type: CollectionType
  /** Absent for views and when the statistics could not be read (`error`). */
  storage?: StorageNumbers
  error?: StatsSectionError
}

export interface DatabaseStats {
  database: string
  /** Null when `dbStats` was refused (`summaryError`). */
  summary: DatabaseSummary | null
  summaryError?: StatsSectionError
  /** Sorted by name; empty when the collections could not be listed (`collectionsError`). */
  collections: CollectionStatsRow[]
  collectionsError?: StatsSectionError
  /** Number of collections and views listed (may exceed `collections.length`). */
  totalCollections: number
  /** More than `MAX_STATS_COLLECTIONS`: the rest have no row. */
  truncated: boolean
  /** ISO time of the reading. */
  fetchedAt: string
}

/** Compression of a WiredTiger collection. */
export interface CompressionInfo {
  /** `block_compressor` of the collection (`snappy`, `zstd`, `zlib`, '' = none). */
  compressor?: string
  /** Uncompressed size / used storage (storage size minus reusable space); absent when unknown. */
  ratio?: number
}

export interface CollectionStorage extends StorageNumbers {
  capped: boolean
  /** Capped collections: largest size in bytes. */
  maxSize?: number
  /** Capped collections: most documents. */
  max?: number
  /** Number of `$collStats` answers (shards); 1 on a replica set or standalone. */
  shards: number
  /** Absent when the storage engine does not report it. */
  compression?: CompressionInfo
}

export interface IndexSize {
  name: string
  /** Index key document, canonical EJSON. */
  key: EjsonPayload
  /** Bytes; absent when the storage statistics are not available. */
  size?: number
}

/** Options from `listCollections`. */
export interface CollectionOptionsSummary {
  capped?: boolean
  /** Capped: size in bytes / most documents, as created. */
  size?: number
  max?: number
  /** Views: the source collection and the pipeline (canonical EJSON array). */
  viewOn?: string
  pipeline?: EjsonPayload
  /** Validation rules (canonical EJSON document) and their level and action. */
  validator?: EjsonPayload
  validationLevel?: string
  validationAction?: string
  /** Time series collections. */
  timeseries?: { timeField: string; metaField?: string; granularity?: string }
}

export interface CollectionStats {
  database: string
  collection: string
  /** False when the collection does not exist (anymore). */
  exists: boolean
  /** Null when unknown (listing refused). */
  type: CollectionType | null
  options?: CollectionOptionsSummary
  optionsError?: StatsSectionError
  /** Absent for views and when refused (`storageError`). */
  storage?: CollectionStorage
  storageError?: StatsSectionError
  /** Absent for views and when refused (`indexesError`). */
  indexes?: IndexSize[]
  indexesError?: StatsSectionError
  fetchedAt: string
}
