import type { AggregationOptionsText } from './aggregation'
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

/** One stage of a saved aggregation pipeline (features/aggregation-editor.md). */
export interface SavedPipelineStage {
  /** `$match`, `$group`, … */
  operator: string
  /** Body in shell syntax, as typed. */
  body: string
  enabled: boolean
  /** The user's label of the stage ("Rename stage"); empty = none. */
  name: string
}

/** A saved aggregation pipeline (Load / Save pipeline), with the same scopes as queries. */
export interface SavedPipeline {
  id: string
  name: string
  scope: SavedQueryScope
  database: string | null
  collection: string | null
  /** Free text typed by the user; empty = none (files written before it load as ''). */
  description: string
  stages: SavedPipelineStage[]
  /** The editor's Options panel when saved; absent = `DEFAULT_AGGREGATION_OPTIONS`. */
  options?: AggregationOptionsText
  createdAt: string
  updatedAt: string
}

/**
 * Where a saved SmartShell script is offered (features/smartshell.md, "Saved scripts"): on
 * the connection it was saved on, or on every connection.
 */
export const SAVED_SCRIPT_SCOPES = ['connection', 'global'] as const
export type SavedScriptScope = (typeof SAVED_SCRIPT_SCOPES)[number]

/** A saved SmartShell script. */
export interface SavedScript {
  id: string
  name: string
  scope: SavedScriptScope
  /** Set for connection scope, null for global scripts. */
  connectionId: string | null
  /** Free text typed by the user; empty = none. */
  description: string
  /** The mongosh code, as typed. */
  code: string
  createdAt: string
  updatedAt: string
}

/**
 * `library:saveScript`. With `id`, updates that script. Without, replaces the script with the
 * same name in the same scope (and connection), or creates a new one.
 */
export interface SaveScriptRequest {
  id?: string
  name: string
  scope: SavedScriptScope
  connectionId: string | null
  /** Absent = keep the description of the script replaced ('' for a new one). */
  description?: string
  code: string
}

export const MAX_SAVED_SCRIPT_DESCRIPTION_LENGTH = 2000

export interface Library {
  queries: SavedQuery[]
  defaults: DefaultQuery[]
  /** Saved aggregation pipelines (features/aggregation-editor.md). */
  pipelines: SavedPipeline[]
  /** Saved SmartShell scripts (features/smartshell.md); older files load with none. */
  scripts: SavedScript[]
}

/**
 * `library:savePipeline`. With `id`, updates that pipeline. Without, replaces the pipeline
 * with the same name in the same scope (and collection), or creates a new one. The whole
 * pipeline is written: to change only the description, resend the rest unchanged.
 */
export interface SavePipelineRequest {
  id?: string
  name: string
  scope: SavedQueryScope
  database: string | null
  collection: string | null
  /** Absent = keep the description of the pipeline replaced ('' for a new one). */
  description?: string
  stages: SavedPipelineStage[]
  /** Absent = no options stored (the defaults apply when loaded). */
  options?: AggregationOptionsText
}

export const MAX_SAVED_PIPELINE_STAGES = 500
/**
 * Longest stage body kept in a saved pipeline; also the bound of the collation, hint and
 * `let` fields of its options.
 */
export const MAX_SAVED_STAGE_BODY_LENGTH = 100_000
export const MAX_SAVED_PIPELINE_DESCRIPTION_LENGTH = 2000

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
