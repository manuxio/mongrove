/**
 * Builds the visual plan (features/visual-explain.md) from a raw explain output: the winning
 * plan as a tree of stages with their statistics, the rejected plans, and the problems worth
 * highlighting. Pure: no I/O, so every output shape is tested with fixtures.
 *
 * Shapes handled:
 * - classic find: `queryPlanner.winningPlan` (+ `executionStats.executionStages`, the same
 *   tree with statistics; `allPlansExecution` with trial statistics of every candidate);
 * - slot-based engine (SBE): `winningPlan.queryPlan` (the tree shown) and
 *   `executionStats.executionStages` (an SBE tree whose stages carry the `planNodeId` of the
 *   query plan stage they implement: their statistics are folded onto it);
 * - aggregation: a `stages` array whose first stage is usually `$cursor` (the query part),
 *   `$facet` branches, `$lookup` statistics; optimised pipelines come in find shape;
 * - sharded clusters: `winningPlan.shards` + `executionStages.shards` (find) and a `shards`
 *   object with `splitPipeline` (aggregation).
 */
import type {
  ExplainIndexBounds,
  ExplainIssue,
  ExplainPlan,
  ExplainPlanDetail,
  ExplainPlanNode,
  ExplainVerbosity
} from '@shared/types/explain'
import { EXPLAIN_ISSUES } from '@shared/types/explain'
import { formatShellValue } from '@shared/query/shell-format'
import { bsonToNumber } from './bson-number'

type Doc = Record<string, unknown>

/** A collection scan that examined at least this many documents is highlighted. */
export const LARGE_SCAN_DOCS = 1000
/** Examined / returned ratio from which a stage is highlighted… */
export const HIGH_EXAMINED_RATIO = 10
/** …when it examined at least this many keys or documents. */
export const HIGH_EXAMINED_MIN = 100

const MAX_DEPTH = 100
const MAX_TEXT_LENGTH = 300

/** Fields of query plan stages shown as detail lines, in this order. */
const DETAIL_FIELDS = [
  'filter',
  'sortPattern',
  'limitAmount',
  'skipAmount',
  'transformBy',
  'direction',
  'foreignCollection',
  'localField',
  'foreignField',
  'asField',
  'strategy'
] as const

/** Child links of classic / query plan stages and of SBE stages. */
const CHILD_FIELDS = ['inputStage', 'outerStage', 'innerStage', 'thenStage', 'elseStage']

/** Stages whose examined / returned ratio means nothing (counting, joins, shard merges). */
const NO_RATIO_STAGES = new Set([
  'COUNT',
  'COUNT_SCAN',
  'DISTINCT_SCAN',
  'EQ_LOOKUP',
  '$lookup',
  'SHARD_MERGE',
  'SHARD_MERGE_SORT',
  'SINGLE_SHARD',
  'SHARDING_FILTER'
])

interface Context {
  nextId: number
  sbe: boolean
  sharded: boolean
  rejected: ExplainPlanNode[]
  rejectedHaveStats: boolean
}

interface StageStats {
  nReturned?: number
  timeMs?: number
  docsExamined?: number
  keysExamined?: number
  usedDisk?: boolean
  spills?: number
}

function asDoc(value: unknown): Doc | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Doc)
    : undefined
}

function asDocs(value: unknown): Doc[] {
  return Array.isArray(value) ? value.map(asDoc).filter((doc): doc is Doc => doc !== undefined) : []
}

function num(value: unknown): number | undefined {
  return bsonToNumber(value)
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function shorten(text: string): string {
  return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH - 1)}…` : text
}

/** Display text of a value: strings as they are, anything else in shell syntax. */
function display(value: unknown): string {
  return shorten(typeof value === 'string' ? value : formatShellValue(value))
}

function newNode(ctx: Context, stage: string): ExplainPlanNode {
  return { id: `n${ctx.nextId++}`, stage, details: [], issues: [], children: [] }
}

function applyStats(node: ExplainPlanNode, stats: StageStats): void {
  if (stats.nReturned !== undefined) node.nReturned = stats.nReturned
  if (stats.timeMs !== undefined) node.timeMs = stats.timeMs
  if (stats.docsExamined !== undefined) node.docsExamined = stats.docsExamined
  if (stats.keysExamined !== undefined) node.keysExamined = stats.keysExamined
  if (stats.usedDisk !== undefined) node.usedDisk = stats.usedDisk
  if (stats.spills !== undefined) node.spills = stats.spills
}

/** Statistics printed on a classic stage (or on an aggregation stage entry). */
function inlineStats(doc: Doc): StageStats {
  const stats: StageStats = {
    nReturned: num(doc.nReturned),
    timeMs: num(doc.executionTimeMillisEstimate) ?? num(doc.executionTimeMillis),
    docsExamined: num(doc.docsExamined) ?? num(doc.totalDocsExamined),
    keysExamined: num(doc.keysExamined) ?? num(doc.totalKeysExamined),
    spills: num(doc.spills)
  }
  if (typeof doc.usedDisk === 'boolean') stats.usedDisk = doc.usedDisk
  return stats
}

function indexBounds(value: unknown): ExplainIndexBounds[] | undefined {
  const bounds = asDoc(value)
  if (!bounds) return undefined
  return Object.entries(bounds).map(([field, list]) => ({
    field,
    bounds: Array.isArray(list) ? list.map((item) => display(item)) : [display(list)]
  }))
}

function details(doc: Doc): ExplainPlanDetail[] {
  const lines: ExplainPlanDetail[] = []
  for (const name of DETAIL_FIELDS) {
    if (doc[name] !== undefined && doc[name] !== null) {
      lines.push({ name, value: display(doc[name]) })
    }
  }
  if (doc.isMultiKey === true) lines.push({ name: 'isMultiKey', value: 'true' })
  return lines
}

function childDocs(doc: Doc): Doc[] {
  const children: Doc[] = []
  for (const field of CHILD_FIELDS) {
    const child = asDoc(doc[field])
    if (child) children.push(child)
  }
  children.push(...asDocs(doc.inputStages))
  return children
}

/**
 * A classic or query-plan stage and its inputs. With `sbeStats`, statistics come from the SBE
 * stages carrying the stage's `planNodeId`; otherwise from the stage itself.
 */
function planNode(
  ctx: Context,
  doc: Doc,
  sbeStats?: Map<number, StageStats>,
  depth = 0
): ExplainPlanNode {
  const node = newNode(ctx, str(doc.stage) ?? '?')
  const indexName = str(doc.indexName)
  if (indexName !== undefined) node.indexName = indexName
  else if (node.stage === 'IDHACK') node.indexName = '_id_'
  const keyPattern = doc.keyPattern ?? doc.indexKeyPattern
  if (keyPattern !== undefined) node.keyPattern = display(keyPattern)
  const bounds = indexBounds(doc.indexBounds)
  if (bounds) node.indexBounds = bounds
  node.details = details(doc)
  if (sbeStats) {
    const id = num(doc.planNodeId)
    const stats = id === undefined ? undefined : sbeStats.get(id)
    if (stats) applyStats(node, stats)
  } else {
    applyStats(node, inlineStats(doc))
  }
  if (depth < MAX_DEPTH) {
    node.children = childDocs(doc).map((child) => planNode(ctx, child, sbeStats, depth + 1))
  }
  return node
}

/**
 * Folds an SBE execution tree onto query plan node ids: the topmost SBE stage of a node gives
 * nReturned and time (it includes the stages below, like classic stages); index stages add
 * their keys, fetch / scan stages their reads as documents examined.
 */
function sbeStatsByNode(root: Doc | undefined): Map<number, StageStats> {
  const map = new Map<number, StageStats>()
  const visit = (doc: Doc, depth: number): void => {
    if (depth > MAX_DEPTH) return
    const id = num(doc.planNodeId)
    if (id !== undefined) {
      let stats = map.get(id)
      if (!stats) {
        stats = { nReturned: num(doc.nReturned), timeMs: num(doc.executionTimeMillisEstimate) }
        map.set(id, stats)
      }
      const stage = str(doc.stage) ?? ''
      if (stage.startsWith('ix')) {
        const keys = num(doc.keysExamined) ?? num(doc.numReads) ?? 0
        stats.keysExamined = (stats.keysExamined ?? 0) + keys
      } else if (stage === 'fetch' || stage === 'seek' || stage === 'scan') {
        stats.docsExamined = (stats.docsExamined ?? 0) + (num(doc.numReads) ?? 0)
      }
      if (doc.usedDisk === true) stats.usedDisk = true
      const spills = num(doc.spills)
      if (spills !== undefined && spills > 0) stats.spills = (stats.spills ?? 0) + spills
    }
    for (const child of childDocs(doc)) visit(child, depth + 1)
  }
  if (root) visit(root, 0)
  return map
}

/** Structure of a plan (stages and indexes), to tell the winner among all candidates. */
function signature(doc: Doc, depth = 0): string {
  if (depth > MAX_DEPTH) return ''
  const children = childDocs(doc).map((child) => signature(child, depth + 1))
  return `${str(doc.stage) ?? ''}:${str(doc.indexName) ?? ''}(${children.join(',')})`
}

function labelShard(nodes: ExplainPlanNode[], shard: string | undefined): ExplainPlanNode[] {
  if (shard !== undefined) for (const node of nodes) node.shard = shard
  return nodes
}

/** The query part of an explain: `{ queryPlanner, executionStats }`. */
function querySection(ctx: Context, section: Doc, shard?: string): ExplainPlanNode | null {
  const planner = asDoc(section.queryPlanner)
  const exec = asDoc(section.executionStats)
  const winning = asDoc(planner?.winningPlan)
  if (winning && Array.isArray(winning.shards)) return shardedQuery(ctx, winning, exec)
  const queryPlan = asDoc(winning?.queryPlan)
  const execStages = asDoc(exec?.executionStages)
  let root: ExplainPlanNode | null = null
  if (queryPlan) {
    ctx.sbe = true
    root = planNode(ctx, queryPlan, sbeStatsByNode(execStages))
  } else if (execStages) {
    root = planNode(ctx, execStages)
  } else if (winning) {
    root = planNode(ctx, winning)
  }
  // Without per-stage statistics (unknown shapes), the totals still belong to the top stage.
  if (root && exec && root.nReturned === undefined) {
    applyStats(root, {
      nReturned: num(exec.nReturned),
      timeMs: num(exec.executionTimeMillis)
    })
  }

  const candidates = asDocs(exec?.allPlansExecution)
  if (!queryPlan && execStages && candidates.some((c) => asDoc(c.executionStages))) {
    // allPlansExecution lists every candidate, the winner included: drop it once.
    const winner = signature(execStages)
    let winnerDropped = false
    for (const candidate of candidates) {
      const stages = asDoc(candidate.executionStages)
      if (!stages) continue
      if (!winnerDropped && signature(stages) === winner) {
        winnerDropped = true
        continue
      }
      ctx.rejected.push(...labelShard([planNode(ctx, stages)], shard))
    }
    ctx.rejectedHaveStats = true
  } else {
    for (const rejected of asDocs(planner?.rejectedPlans)) {
      const plan = asDoc(rejected.queryPlan) ?? rejected
      ctx.rejected.push(...labelShard([planNode(ctx, plan)], shard))
    }
  }
  return root
}

/** Sharded find: a merge stage over the plan of each shard. */
function shardedQuery(ctx: Context, winning: Doc, exec: Doc | undefined): ExplainPlanNode {
  ctx.sharded = true
  const execStages = asDoc(exec?.executionStages)
  const root = newNode(ctx, str(winning.stage) ?? 'SHARD_MERGE')
  applyStats(root, inlineStats(execStages ?? exec ?? {}))
  const execShards = asDocs(execStages?.shards)
  const allPlans = asDocs(exec?.allPlansExecution)
  asDocs(winning.shards).forEach((shard, index) => {
    const name = str(shard.shardName)
    const shardExec =
      execShards.find((candidate) => name !== undefined && candidate.shardName === name) ??
      execShards[index]
    const shardPlans = allPlans.find((candidate) => candidate.shardName === name)?.allPlans
    const section: Doc = {
      queryPlanner: { winningPlan: shard.winningPlan, rejectedPlans: shard.rejectedPlans },
      ...(shardExec
        ? {
            executionStats: {
              ...shardExec,
              ...(shardPlans !== undefined ? { allPlansExecution: shardPlans } : {})
            }
          }
        : {})
    }
    const child = querySection(ctx, section, name)
    if (child) {
      if (name !== undefined) child.shard = name
      root.children.push(child)
    }
  })
  return root
}

/** One entry of an aggregation `stages` array. */
function pipelineNode(ctx: Context, doc: Doc, depth: number): ExplainPlanNode | null {
  const name = Object.keys(doc).find((key) => key.startsWith('$'))
  if (name === undefined) return null
  const spec = doc[name]
  const node = newNode(ctx, name)
  applyStats(node, {
    nReturned: num(doc.nReturned),
    timeMs: num(doc.executionTimeMillisEstimate),
    spills: num(doc.spills),
    ...(typeof doc.usedDisk === 'boolean' ? { usedDisk: doc.usedDisk } : {})
  })
  if (name === '$cursor') {
    const section = asDoc(spec)
    const child = section ? querySection(ctx, section) : null
    if (child) node.children.push(child)
    return node
  }
  if (name === '$facet') {
    for (const [branch, stages] of Object.entries(asDoc(spec) ?? {})) {
      const child = Array.isArray(stages) ? pipeline(ctx, stages, null, depth + 1) : null
      if (child) {
        child.branch = branch
        node.children.push(child)
      }
    }
    return node
  }
  node.spec = display(spec)
  if (name === '$lookup') {
    applyStats(node, {
      docsExamined: num(doc.totalDocsExamined),
      keysExamined: num(doc.totalKeysExamined)
    })
    const scans = num(doc.collectionScans)
    if (scans !== undefined) node.details.push({ name: 'collectionScans', value: String(scans) })
    if (Array.isArray(doc.indexesUsed)) {
      node.details.push({ name: 'indexesUsed', value: display(doc.indexesUsed) })
    }
  }
  return node
}

/** An aggregation pipeline, last stage on top; `bottom` is the input of the first stage. */
function pipeline(
  ctx: Context,
  stages: unknown[],
  bottom: ExplainPlanNode | null,
  depth = 0
): ExplainPlanNode | null {
  if (depth > MAX_DEPTH) return bottom
  let below = bottom
  for (const raw of stages) {
    const doc = asDoc(raw)
    const node = doc ? pipelineNode(ctx, doc, depth) : null
    if (!node) continue
    if (below) node.children.push(below)
    below = node
  }
  return below
}

/** Sharded aggregation: the merging part on top of one pipeline per shard. */
function shardedAggregation(ctx: Context, explain: Doc, shards: Doc): ExplainPlanNode | null {
  ctx.sharded = true
  const merge = newNode(ctx, 'SHARD_MERGE')
  const mergeType = str(explain.mergeType)
  if (mergeType !== undefined) merge.details.push({ name: 'mergeType', value: mergeType })
  for (const [name, value] of Object.entries(shards)) {
    const section = asDoc(value)
    const child = section ? top(ctx, section) : null
    if (child) {
      child.shard = name
      merge.children.push(child)
    }
  }
  const mergerPart = asDoc(explain.splitPipeline)?.mergerPart
  return Array.isArray(mergerPart) ? pipeline(ctx, mergerPart, merge) : merge
}

function top(ctx: Context, explain: Doc): ExplainPlanNode | null {
  if (Array.isArray(explain.stages)) return pipeline(ctx, explain.stages, null)
  const shards = asDoc(explain.shards)
  if (shards) return shardedAggregation(ctx, explain, shards)
  if (asDoc(explain.queryPlanner)) return querySection(ctx, explain)
  return null
}

function hasIssue(node: ExplainPlanNode, issue: ExplainIssue): boolean {
  return node.issues.includes(issue)
}

function findIssues(node: ExplainPlanNode): void {
  const docs = node.docsExamined ?? 0
  const keys = node.keysExamined ?? 0
  if (node.stage === 'COLLSCAN' && docs >= LARGE_SCAN_DOCS) node.issues.push('collectionScan')
  if (node.stage === '$lookup' && docs >= LARGE_SCAN_DOCS) {
    const scans = node.details.find((detail) => detail.name === 'collectionScans')
    if (scans && Number(scans.value) > 0) node.issues.push('collectionScan')
  }
  if (node.stage === 'SORT' || node.stage === '$sort') node.issues.push('inMemorySort')
  const examined = Math.max(docs, keys)
  if (
    !NO_RATIO_STAGES.has(node.stage) &&
    !hasIssue(node, 'collectionScan') &&
    node.nReturned !== undefined &&
    examined >= HIGH_EXAMINED_MIN &&
    examined >= HIGH_EXAMINED_RATIO * Math.max(node.nReturned, 1)
  ) {
    node.issues.push('highExaminedRatio')
  }
  if (node.usedDisk === true || (node.spills ?? 0) > 0) node.issues.push('diskUse')
}

function walk(node: ExplainPlanNode, visit: (node: ExplainPlanNode) => void): void {
  visit(node)
  for (const child of node.children) walk(child, visit)
}

/** Issues, self time and time share of every node of a tree. */
function finish(root: ExplainPlanNode): number {
  let total = 0
  walk(root, (node) => {
    if (node.timeMs !== undefined) total = Math.max(total, node.timeMs)
  })
  // $facet branches read the $facet's input: their bottom stage's time includes it.
  const inputTime = new Map<ExplainPlanNode, number>()
  walk(root, (node) => {
    if (node.stage !== '$facet') return
    const input = node.children.find((child) => child.branch === undefined)?.timeMs ?? 0
    for (const branch of node.children) {
      if (branch.branch === undefined) continue
      let bottom = branch
      while (bottom.children[0]) bottom = bottom.children[0]
      inputTime.set(bottom, input)
    }
  })
  walk(root, (node) => {
    findIssues(node)
    if (node.timeMs === undefined) return
    const times = node.children.map((child) => child.timeMs ?? 0)
    // Branches and their input run interleaved: the slowest one bounds the $facet's inputs.
    const inputs =
      node.stage === '$facet'
        ? Math.max(0, ...times)
        : (inputTime.get(node) ?? 0) + times.reduce((sum, time) => sum + time, 0)
    node.selfTimeMs = Math.max(0, node.timeMs - inputs)
    // A plan that took 0 ms has no meaningful shares.
    if (total > 0) node.timeShare = Math.min(1, node.selfTimeMs / total)
  })
  return total
}

/** Builds the visual plan of an explain output (any verbosity, any server version). */
export function buildExplainPlan(explain: Doc, verbosity: ExplainVerbosity): ExplainPlan {
  const ctx: Context = {
    nextId: 0,
    sbe: explain.explainVersion === '2',
    sharded: false,
    rejected: [],
    rejectedHaveStats: false
  }
  const root = top(ctx, explain)
  const totalTimeMs = root ? finish(root) : 0
  for (const rejected of ctx.rejected) finish(rejected)
  const found = new Set<ExplainIssue>()
  if (root) walk(root, (node) => node.issues.forEach((issue) => found.add(issue)))
  return {
    verbosity,
    engine: ctx.sbe ? 'sbe' : 'classic',
    sharded: ctx.sharded,
    root,
    rejectedPlans: ctx.rejected,
    rejectedPlansHaveStats: ctx.rejectedHaveStats && ctx.rejected.length > 0,
    issues: EXPLAIN_ISSUES.filter((issue) => found.has(issue)),
    totalTimeMs
  }
}
