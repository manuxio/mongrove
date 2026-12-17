/**
 * Index management requests (features/indexes.md). Index keys, partial filters and full
 * index specifications are canonical EJSON payloads; never plain JS values.
 */
import type { EjsonPayload } from '../bson-serialize'
import type { CollectionRef, IndexInfo } from './explorer'

/** Usage of an index since the server (re)started or the index was created (`$indexStats`). */
export interface IndexUsage {
  /** Operations that used the index (summed over the members / shards that answered). */
  ops: number
  /** ISO 8601 time from which `ops` is counted (the earliest of the members that answered). */
  since: string
}

/** One index with everything the Indexes tab shows. */
export interface IndexDetails extends IndexInfo {
  /** The whole index specification as listed by `listIndexes`, canonical EJSON. */
  spec: EjsonPayload
  /** Size in bytes (`$collStats` storage stats); absent when unknown. */
  size?: number
  /** Absent when `$indexStats` is not available (privileges, views) or has no entry. */
  usage?: IndexUsage
  /** The index is still being built (it has no size and no usage yet). */
  building?: boolean
}

/**
 * An index build in progress (one `createIndexes` command, which may build several indexes
 * together), from `$currentOp`.
 */
export interface IndexBuild {
  /** Names of the indexes built together; a build is cancelled as a whole. */
  indexes: string[]
  /** Key document of each index, canonical EJSON, in the order of `indexes`. */
  keys: EjsonPayload[]
  /** Documents scanned / to scan in the current phase, when the server reports it. */
  progress?: { done: number; total: number }
  /** Seconds since the build started, when the server reports it. */
  secondsRunning?: number
}

export interface ListIndexDetailsResponse {
  indexes: IndexDetails[]
  /** False when `$indexStats` failed (usually missing privileges): usage is unknown. */
  usageAvailable: boolean
  /** False when `$collStats` failed: sizes are unknown. */
  sizeAvailable: boolean
  /** Index builds in progress on the collection (`$currentOp`). */
  builds: IndexBuild[]
  /** False when `$currentOp` failed (privileges): builds in progress are unknown. */
  buildsAvailable: boolean
}

/** Options of a new index. Only the options the form offers; the server validates them. */
export interface CreateIndexOptions {
  /** Omitted: the server builds the default name (`a_1_b_-1`). */
  name?: string
  unique?: boolean
  sparse?: boolean
  hidden?: boolean
  /** TTL in seconds (0 to 2147483647); only valid on a single date field. */
  expireAfterSeconds?: number
  /** Canonical EJSON document. */
  partialFilterExpression?: EjsonPayload
  /** Canonical EJSON collation document, e.g. `{ locale: "en", strength: 2 }`. */
  collation?: EjsonPayload
  /** Text indexes: weight of each field, canonical EJSON document. */
  weights?: EjsonPayload
  /** Text indexes: `default_language` (e.g. `english`, `none`). */
  defaultLanguage?: string
  /** Wildcard indexes: fields included (1) or excluded (0), canonical EJSON document. */
  wildcardProjection?: EjsonPayload
}

export interface CreateIndexRequest extends CollectionRef {
  /** Canonical EJSON key document, e.g. `{ a: 1, b: -1 }` or `{ "$**": "text" }`. */
  keys: EjsonPayload
  options: CreateIndexOptions
}

export interface CreateIndexResponse {
  /** The name of the created (or already existing, identical) index. */
  name: string
}

export interface DropIndexRequest extends CollectionRef {
  name: string
  /**
   * The collection name as typed by the user. Required (and must equal `collection`) when the
   * connection has *Typed confirmation* on.
   */
  confirmName?: string
}

/**
 * Cancels an index build in progress (killOp of the build). `indexes` are the names of the
 * build as listed in `ListIndexDetailsResponse.builds`.
 */
export interface CancelIndexBuildRequest extends CollectionRef {
  indexes: string[]
  /** The collection name as typed, when the connection has *Typed confirmation* on. */
  confirmName?: string
}

export interface SetIndexHiddenRequest extends CollectionRef {
  name: string
  hidden: boolean
}

/** The `_id` index can be neither dropped nor hidden. */
export const ID_INDEX_NAME = '_id_'

/** Largest TTL accepted by the server (int32). */
export const MAX_EXPIRE_AFTER_SECONDS = 2_147_483_647

/** Longest index name accepted in a request (defensive bound). */
export const MAX_INDEX_NAME_LENGTH = 1024

/** Longest text index `default_language` accepted in a request (defensive bound). */
export const MAX_INDEX_LANGUAGE_LENGTH = 64

/** Most indexes one cancel request may name (one createIndexes command). */
export const MAX_INDEXES_PER_BUILD = 64

/** Error codes (keys of the `indexes` namespace) sent by the indexes channels. */
export const INDEX_ERROR_CODES = {
  /** Typed confirmation missing or wrong. */
  confirmationRequired: 'indexes:errors.confirmationRequired',
  /** The `_id` index cannot be dropped or hidden. */
  idIndex: 'indexes:errors.idIndex',
  /** No index with that name. */
  notFound: 'indexes:errors.notFound',
  /** An index with the same name or keys but other options exists. */
  conflict: 'indexes:errors.conflict',
  /** The index could not be built (e.g. duplicate keys for a unique index). */
  buildFailed: 'indexes:errors.buildFailed',
  /** No build in progress for those indexes (it ended meanwhile). */
  buildNotFound: 'indexes:errors.buildNotFound'
} as const
