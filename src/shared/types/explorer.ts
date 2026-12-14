import type { EjsonPayload } from '../bson-serialize'

/** A database of a live connection. */
export interface DatabaseInfo {
  name: string
  sizeOnDisk?: number
  empty?: boolean
}

export type CollectionType = 'collection' | 'view' | 'timeseries'

export interface CollectionInfo {
  name: string
  type: CollectionType
  /** For views: the source collection. */
  viewOn?: string
}

/** The children of a database node in the tree (§2). */
export interface DatabaseContents {
  /** Regular collections and views, excluding GridFS and system.* ones. Sorted by name. */
  collections: CollectionInfo[]
  /** Bucket names detected from `<bucket>.files` + `<bucket>.chunks` pairs. Sorted. */
  gridFsBuckets: string[]
  /** `system.*` collections. Sorted. */
  system: CollectionInfo[]
}

export interface IndexInfo {
  name: string
  /** Index key document, canonical EJSON (e.g. { a: 1, b: -1 } or { "$**": "text" }). */
  key: EjsonPayload
  unique: boolean
  sparse: boolean
  hidden: boolean
  /** TTL, when set. */
  expireAfterSeconds?: number
  /** Canonical EJSON, when the index is partial. */
  partialFilterExpression?: EjsonPayload
}

/** Addresses a collection of a live connection. */
export interface CollectionRef {
  connectionId: string
  database: string
  collection: string
}
