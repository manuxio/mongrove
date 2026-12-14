import type { ExplainSummary } from '@shared/types/query'
import { bsonToNumber } from './bson-number'

type Doc = Record<string, unknown>

function asDoc(value: unknown): Doc | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Doc)
    : undefined
}

/** Numbers in explain output may be JS numbers, Long, Int32 or Double. */
function toNumber(value: unknown): number {
  return bsonToNumber(value) ?? 0
}

/**
 * The root of a plan tree: classic plans are the winningPlan itself; SBE plans (MongoDB 7/8)
 * nest it under `queryPlan`; sharded plans list one winning plan per shard.
 */
function planRoot(plan: Doc | undefined): Doc | undefined {
  if (!plan) return undefined
  const queryPlan = asDoc(plan.queryPlan)
  if (queryPlan) return queryPlan
  if (Array.isArray(plan.shards)) {
    const shards = plan.shards
      .map((shard) => planRoot(asDoc(asDoc(shard)?.winningPlan)))
      .filter((root): root is Doc => root !== undefined)
    return { stage: plan.stage ?? 'SHARD_MERGE', inputStages: shards }
  }
  return plan
}

/** Depth-first walk over inputStage / inputStages, outermost first. */
function walkStages(node: Doc | undefined, visit: (stage: Doc) => void, depth = 0): void {
  if (!node || depth > 100) return
  visit(node)
  walkStages(asDoc(node.inputStage), visit, depth + 1)
  if (Array.isArray(node.inputStages)) {
    for (const child of node.inputStages) walkStages(asDoc(child), visit, depth + 1)
  }
}

/** Explain of a find on a view comes in aggregation shape: `stages[0].$cursor`. */
function findSection(explain: Doc): Doc {
  if (asDoc(explain.queryPlanner)) return explain
  const firstStage = Array.isArray(explain.stages) ? asDoc(explain.stages[0]) : undefined
  return asDoc(firstStage?.$cursor) ?? explain
}

/** Builds the summary shown above the raw explain("executionStats") output. */
export function summarizeExplain(explain: Doc): ExplainSummary {
  const section = findSection(explain)
  const root = planRoot(asDoc(asDoc(section.queryPlanner)?.winningPlan))
  const stages: string[] = []
  let indexName: string | undefined
  let isCollectionScan = false
  walkStages(root, (node) => {
    const stage = typeof node.stage === 'string' ? node.stage : undefined
    if (stage) stages.push(stage)
    if (stage === 'COLLSCAN') isCollectionScan = true
    if (indexName === undefined) {
      if (typeof node.indexName === 'string') indexName = node.indexName
      else if (stage === 'IDHACK') indexName = '_id_'
    }
  })
  const stats = asDoc(section.executionStats) ?? asDoc(explain.executionStats) ?? {}
  const summary: ExplainSummary = {
    stages,
    isCollectionScan,
    docsExamined: toNumber(stats.totalDocsExamined),
    keysExamined: toNumber(stats.totalKeysExamined),
    docsReturned: toNumber(stats.nReturned),
    executionTimeMs: toNumber(stats.executionTimeMillis)
  }
  if (indexName !== undefined) summary.indexName = indexName
  return summary
}
