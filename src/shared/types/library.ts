import type { QueryText } from './query'

/**
 * Saved queries and default queries (PROJECT.md §4, features/saved-queries.md). Collection
 * scope is keyed by database and collection names, not by connection: the same query can be
 * loaded on the same collection of another connection (e.g. test and production).
 */

export const SAVED_QUERY_SCOPES = ['collection', 'global'] as const
export type SavedQueryScope = (typeof SAVED_QUERY_SCOPES)[number]

export interface SavedQuery {
  id: string
  name: string
  scope: SavedQueryScope
  /** Set for collection scope, null for global queries. */
  database: string | null
  collection: string | null
  /** Find query (the aggregation editor will add pipelines). */
  type: 'find'
  query: QueryText
  createdAt: string
  updatedAt: string
}

/** Query pre-filled (and run) when the collection is opened. */
export interface DefaultQuery {
  database: string
  collection: string
  query: QueryText
  updatedAt: string
}

export interface Library {
  queries: SavedQuery[]
  defaults: DefaultQuery[]
}

/**
 * `library:save`. With `id`, updates that query. Without, replaces the query with the same
 * name in the same scope (and collection), or creates a new one.
 */
export interface SaveQueryRequest {
  id?: string
  name: string
  scope: SavedQueryScope
  database: string | null
  collection: string | null
  query: QueryText
}

export interface DeleteSavedQueryRequest {
  id: string
}

/** `library:setDefault`: `query: null` removes the default. */
export interface SetDefaultQueryRequest {
  database: string
  collection: string
  query: QueryText | null
}

export const MAX_SAVED_QUERY_NAME_LENGTH = 200
export const MAX_SAVED_QUERIES = 5000
