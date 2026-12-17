import type { EjsonPayload } from '../bson-serialize'
import type { ReadPreferenceMode } from './connection'
import type { ExplainPlan, ExplainVerbosity } from './explain'
import type { CollectionRef } from './explorer'

/**
 * A find query as typed by the user (§4). Query, projection and sort are the raw texts in
 * shell syntax; main parses them again with the shared parser (never trusts the renderer's
 * parse result, never evaluates them).
 */
export interface QueryText {
  filter: string
  projection: string
  sort: string
  /** User skip (≥ 0). */
  skip: number
  /** User limit (0 = no limit). */
  limit: number
}

export interface QueryOptions {
  /** Overrides the connection's read preference for this tab (§16). */
  readPreference?: ReadPreferenceMode
  /** Query timeout in ms; 0 = no timeout. */
  maxTimeMS?: number
  /**
   * Id chosen by the renderer, used by `query:cancel` to stop this operation (Stop button).
   * Must be unique among running operations.
   */
  operationId: string
}

export interface FindRequest extends CollectionRef, QueryOptions {
  query: QueryText
  /** Page to read: effective skip = query.skip + page * pageSize. */
  page: number
  pageSize: number
}

export interface FindResponse {
  /** Canonical EJSON array of documents. */
  documents: EjsonPayload
  /** Effective skip used (first document index, 0-based). */
  firstIndex: number
  /** True when at least one more document exists after this page (within the user limit). */
  hasMore: boolean
  durationMs: number
}

export interface CountRequest extends CollectionRef, QueryOptions {
  query: QueryText
}

export interface CountResponse {
  /** Number of documents matched, after applying the user's skip/limit. */
  count: number
  durationMs: number
}

export interface ExplainRequest extends CollectionRef, QueryOptions {
  query: QueryText
  /** Default `executionStats`; `allPlansExecution` adds trial stats of rejected plans. */
  verbosity?: ExplainVerbosity
}

/** Summary shown above the raw explain output (§4). */
export interface ExplainSummary {
  /** Winning plan stages, outermost first, e.g. ["FETCH", "IXSCAN"]. */
  stages: string[]
  /** Index used, when the winning plan has an IXSCAN. */
  indexName?: string
  isCollectionScan: boolean
  docsExamined: number
  keysExamined: number
  docsReturned: number
  executionTimeMs: number
}

export interface ExplainResponse {
  summary: ExplainSummary
  /** Winning plan as a tree of stages, for the visual plan (features/visual-explain.md). */
  plan: ExplainPlan
  /** Full explain output, canonical EJSON. */
  raw: EjsonPayload
}

export interface CancelRequest {
  operationId: string
}

/** Error position in the original text (1-based line and column). */
export interface ParseErrorPosition {
  line: number
  column: number
}

/** Result of parsing one shell-syntax field. */
export type ShellParseResult =
  | { ok: true; value: unknown }
  | { ok: false; error: { code: string; position?: ParseErrorPosition } }
