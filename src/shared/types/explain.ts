/**
 * Visual explain (features/visual-explain.md): the winning plan of an explain output as a tree
 * of stages, built in main from the raw output and drawn by the renderer as stage cards.
 * Every value here is display data (counts, milliseconds, MongoDB names, shell-syntax text):
 * the raw output, with its BSON types, travels next to it as canonical EJSON.
 */

/** `executionStats` by default; `allPlansExecution` adds trial statistics of rejected plans. */
export type ExplainVerbosity = 'executionStats' | 'allPlansExecution'

export const EXPLAIN_VERBOSITIES: readonly ExplainVerbosity[] = [
  'executionStats',
  'allPlansExecution'
]

/** Query engine that produced the plan: classic, or slot-based (SBE, MongoDB 6+). */
export type ExplainEngine = 'classic' | 'sbe'

/**
 * Problems highlighted on a stage card:
 * - `collectionScan`: COLLSCAN (or a $lookup scanning the foreign collection) that examined
 *   many documents;
 * - `inMemorySort`: blocking sort done in memory (SORT, $sort) instead of using an index;
 * - `highExaminedRatio`: the stage examined many more keys or documents than it returned;
 * - `diskUse`: the stage spilled to disk.
 */
export type ExplainIssue = 'collectionScan' | 'inMemorySort' | 'highExaminedRatio' | 'diskUse'

export const EXPLAIN_ISSUES: readonly ExplainIssue[] = [
  'collectionScan',
  'inMemorySort',
  'highExaminedRatio',
  'diskUse'
]

/** One detail line of a stage: a MongoDB field name and its value in shell syntax. */
export interface ExplainPlanDetail {
  /** MongoDB field name (`filter`, `sortPattern`, `limitAmount`…), shown as it is. */
  name: string
  value: string
}

export interface ExplainIndexBounds {
  field: string
  /** Bounds as printed by the server, e.g. `["c3", "c3"]` or `[MinKey, MaxKey]`. */
  bounds: string[]
}

export interface ExplainPlanNode {
  /** Unique within the plan (path from the root), stable across renders. */
  id: string
  /** Stage name as MongoDB prints it: COLLSCAN, IXSCAN, $group, $cursor… */
  stage: string
  /** Shard that runs this subtree (sharded clusters), on the shard's top stage. */
  shard?: string
  /** $facet branch name, on the branch's top stage. */
  branch?: string
  indexName?: string
  /** Key pattern in shell syntax, e.g. `{ cat: 1, qty: -1 }`. */
  keyPattern?: string
  indexBounds?: ExplainIndexBounds[]
  /** Stage specification in shell syntax (aggregation stages), shortened when long. */
  spec?: string
  details: ExplainPlanDetail[]
  nReturned?: number
  docsExamined?: number
  keysExamined?: number
  /** executionTimeMillisEstimate: includes the time of the stages below. */
  timeMs?: number
  /** Time spent in this stage alone: timeMs minus the time of its inputs. */
  selfTimeMs?: number
  /** selfTimeMs as a share (0–1) of the whole plan's time; absent when the plan took 0 ms. */
  timeShare?: number
  usedDisk?: boolean
  spills?: number
  issues: ExplainIssue[]
  /** Input stages, in the order MongoDB lists them. */
  children: ExplainPlanNode[]
}

export interface ExplainPlan {
  verbosity: ExplainVerbosity
  /** `sbe` when any part of the plan runs in the slot-based engine. */
  engine: ExplainEngine
  sharded: boolean
  /** Final stage (top of the tree); null when the output has no recognisable plan. */
  root: ExplainPlanNode | null
  /** Candidate plans the planner rejected, without the winner. */
  rejectedPlans: ExplainPlanNode[]
  /** Whether the rejected plans carry trial statistics (allPlansExecution). */
  rejectedPlansHaveStats: boolean
  /** Every issue found in the winning plan, once each, in EXPLAIN_ISSUES order. */
  issues: ExplainIssue[]
  /** Time of the whole plan in ms (base of the time shares). */
  totalTimeMs: number
}
