import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EJSON } from 'bson'
import { describe, expect, it } from 'vitest'
import type { ExplainPlanNode } from '@shared/types/explain'
import { buildExplainPlan } from './explain-plan'

type Doc = Record<string, unknown>

/**
 * Fixtures: classic-* and sbe-aggregate-* were captured from a MongoDB 8 server; the others
 * (SBE find with nested loop join, sharded find and aggregation, $lookup scanning and $sort
 * spilling to disk) are written from the documented output shapes.
 * `relaxed: false` turns every number into Int32 / Double / Long, as older drivers return them.
 */
function fixture(name: string, relaxed = true): Doc {
  const text = readFileSync(join(import.meta.dirname, 'explain-fixtures', `${name}.json`), 'utf8')
  return EJSON.parse(text, { relaxed }) as Doc
}

/** One line per stage: indentation = depth, then the stage and its key facts. */
function outline(node: ExplainPlanNode | null, depth = 0): string {
  if (!node) return ''
  const facts = [
    node.shard && `shard=${node.shard}`,
    node.branch && `branch=${node.branch}`,
    node.indexName && `index=${node.indexName}`,
    node.nReturned !== undefined && `n=${node.nReturned}`,
    node.docsExamined !== undefined && `docs=${node.docsExamined}`,
    node.keysExamined !== undefined && `keys=${node.keysExamined}`,
    node.timeMs !== undefined && `ms=${node.timeMs}`,
    node.issues.length > 0 && `!${node.issues.join(',')}`
  ].filter(Boolean)
  const line = `${'  '.repeat(depth)}${node.stage} ${facts.join(' ')}`.trimEnd()
  return [line, ...node.children.map((child) => outline(child, depth + 1))].join('\n')
}

describe('buildExplainPlan — classic find', () => {
  it('draws a collection scan under an in-memory sort', () => {
    const plan = buildExplainPlan(fixture('classic-find-collscan-sort', false), 'executionStats')
    expect(plan).toMatchObject({ engine: 'classic', sharded: false, rejectedPlans: [] })
    expect(outline(plan.root)).toBe(
      ['SORT n=20 ms=0 !inMemorySort', '  COLLSCAN n=2900 docs=3000 ms=0 !collectionScan'].join(
        '\n'
      )
    )
    expect(plan.issues).toEqual(['collectionScan', 'inMemorySort'])
    // 0 ms in total: no time shares.
    expect(plan.root?.timeShare).toBeUndefined()
    expect(plan.root?.details).toContainEqual({ name: 'sortPattern', value: '{ i: -1 }' })
    expect(plan.root?.details).toContainEqual({ name: 'limitAmount', value: '20' })
    expect(plan.root?.children[0]?.details).toContainEqual({
      name: 'filter',
      value: '{ i: { $gte: 100 } }'
    })
  })

  it('shows index name, key pattern and bounds, and rejected plans with trial stats', () => {
    const plan = buildExplainPlan(fixture('classic-find-all-plans'), 'allPlansExecution')
    expect(outline(plan.root)).toBe(
      [
        'LIMIT n=5 ms=0',
        '  PROJECTION_COVERED n=5 ms=0',
        '    SKIP n=5 ms=0',
        '      IXSCAN index=cat_1_qty_-1 n=7 keys=7 ms=0'
      ].join('\n')
    )
    const ixscan = plan.root?.children[0]?.children[0]?.children[0]
    expect(ixscan).toMatchObject({
      keyPattern: '{ cat: 1, qty: -1 }',
      indexBounds: [
        { field: 'cat', bounds: ['["c3", "c3"]'] },
        { field: 'qty', bounds: ['[inf, 10)'] }
      ]
    })
    expect(plan.rejectedPlansHaveStats).toBe(true)
    expect(plan.rejectedPlans).toHaveLength(1)
    expect(outline(plan.rejectedPlans[0] ?? null)).toContain('FETCH n=0 docs=7 ms=0')
    expect(outline(plan.rejectedPlans[0] ?? null)).toContain('IXSCAN index=qty_1')
  })

  it('lists rejected plans without stats under executionStats', () => {
    const raw = fixture('classic-find-all-plans')
    const exec = raw.executionStats as Doc
    delete exec.allPlansExecution
    const plan = buildExplainPlan(raw, 'executionStats')
    expect(plan.rejectedPlansHaveStats).toBe(false)
    expect(outline(plan.rejectedPlans[0] ?? null)).toContain('FETCH')
    expect(plan.rejectedPlans[0]?.nReturned).toBeUndefined()
  })

  it('flags a fetch that examines far more documents than it returns', () => {
    const plan = buildExplainPlan(fixture('classic-find-fetch-filter'), 'executionStats')
    const fetch = plan.root
    expect(fetch?.stage).toBe('FETCH')
    expect(fetch?.issues).toContain('highExaminedRatio')
    expect(fetch?.children[0]?.issues).toEqual([])
  })

  it('handles express plans with a string key pattern', () => {
    const plan = buildExplainPlan(fixture('classic-find-express'), 'executionStats')
    expect(plan.root).toMatchObject({
      stage: 'EXPRESS_IXSCAN',
      indexName: '_id_',
      keyPattern: '{ _id: 1 }',
      nReturned: 1,
      docsExamined: 1,
      keysExamined: 1,
      issues: []
    })
  })
})

describe('buildExplainPlan — slot-based engine', () => {
  it('folds SBE stage statistics onto the query plan by planNodeId', () => {
    const plan = buildExplainPlan(fixture('sbe-find-nlj', false), 'executionStats')
    expect(plan.engine).toBe('sbe')
    expect(outline(plan.root)).toBe(
      [
        'SORT n=12 ms=38 !inMemorySort,diskUse',
        '  FETCH n=12 docs=1500 ms=30 !highExaminedRatio',
        '    IXSCAN index=customerId_1 n=1500 keys=1500 ms=10'
      ].join('\n')
    )
    expect(plan.root).toMatchObject({ usedDisk: true, spills: 2, selfTimeMs: 8 })
    expect(plan.root?.children[0]).toMatchObject({ selfTimeMs: 20 })
    expect(plan.root?.children[0]?.timeShare).toBeCloseTo(20 / 38)
    expect(plan.rejectedPlans).toHaveLength(1)
    expect(plan.rejectedPlans[0]).toMatchObject({ stage: 'FETCH' })
    expect(plan.rejectedPlans[0]?.children[0]).toMatchObject({ indexName: 'status_1' })
  })

  it('shows a pushed-down $group under $cursor, then the classic $sort', () => {
    const plan = buildExplainPlan(fixture('sbe-aggregate-group'), 'executionStats')
    expect(plan.engine).toBe('sbe')
    expect(outline(plan.root)).toBe(
      [
        '$sort n=10 ms=4 !inMemorySort',
        '  $cursor n=10 ms=4',
        '    GROUP n=10 ms=3',
        '      FETCH n=2700 docs=2700 ms=3',
        '        IXSCAN index=qty_1 n=2700 keys=2700 ms=0'
      ].join('\n')
    )
    expect(plan.root?.spec).toBe('{ sortKey: { n: -1 } }')
  })

  it('shows an SBE $lookup (EQ_LOOKUP) with its foreign collection', () => {
    const plan = buildExplainPlan(fixture('sbe-aggregate-lookup'), 'executionStats')
    const stages = outline(plan.root)
      .split('\n')
      .map((line) => line.trim().split(' ')[0])
    expect(stages.slice(0, 3)).toEqual(['$project', '$addFields', '$cursor'])
    const lookup = plan.root?.children[0]?.children[0]?.children[0]
    expect(lookup).toMatchObject({ stage: 'EQ_LOOKUP', indexName: '_id_', nReturned: 10 })
    expect(lookup?.details).toContainEqual({ name: 'foreignCollection', value: 't.cats' })
    expect(lookup?.keysExamined).toBe(10)
    expect(outline(lookup ?? null)).toContain('IXSCAN index=qty_1 n=10 keys=10')
    expect(plan.issues).toEqual([])
  })
})

describe('buildExplainPlan — aggregation', () => {
  it('draws $facet branches with their names', () => {
    const plan = buildExplainPlan(fixture('classic-aggregate-facet'), 'executionStats')
    expect(plan.engine).toBe('classic')
    expect(outline(plan.root)).toBe(
      [
        '$facet n=1 ms=2',
        '  $project branch=a n=1 ms=2',
        '    $group n=1 ms=2',
        '      $internalFacetTeeConsumer n=300 ms=2',
        '  $unwind n=300 ms=1',
        '    $cursor n=300 ms=1',
        '      PROJECTION_SIMPLE n=300 ms=0',
        '        FETCH n=300 docs=300 ms=0',
        '          IXSCAN index=cat_1_qty_-1 n=300 keys=300 ms=0'
      ].join('\n')
    )
  })

  it('does not count the $facet input again in its branches', () => {
    const plan = buildExplainPlan(
      {
        stages: [
          { $cursor: {}, nReturned: 10, executionTimeMillisEstimate: 40 },
          {
            $facet: {
              a: [{ $internalFacetTeeConsumer: {}, executionTimeMillisEstimate: 45 }],
              b: [{ $internalFacetTeeConsumer: {}, executionTimeMillisEstimate: 30 }]
            },
            executionTimeMillisEstimate: 50
          }
        ]
      },
      'executionStats'
    )
    const [a, b, input] = plan.root?.children ?? []
    expect(plan.root?.selfTimeMs).toBe(5)
    expect(a?.selfTimeMs).toBe(5)
    expect(b?.selfTimeMs).toBe(0)
    expect(input?.selfTimeMs).toBe(40)
  })

  it('reads an optimised pipeline in find shape', () => {
    const plan = buildExplainPlan(fixture('classic-aggregate-optimized'), 'executionStats')
    expect(outline(plan.root)).toBe(
      [
        'SKIP n=3 ms=0',
        '  SORT n=8 ms=0 !inMemorySort',
        '    COLLSCAN n=3000 docs=3000 ms=0 !collectionScan'
      ].join('\n')
    )
  })

  it('flags a scanning $lookup and a $sort spilling to disk, with time shares', () => {
    const plan = buildExplainPlan(fixture('classic-aggregate-lookup-disk', false), 'executionStats')
    expect(outline(plan.root)).toBe(
      [
        '$sort n=50000 ms=880 !inMemorySort,diskUse',
        '  $lookup n=50000 docs=2500000 keys=0 ms=700 !collectionScan',
        '    $cursor n=50000 ms=130',
        '      COLLSCAN n=50000 docs=50000 ms=120 !collectionScan'
      ].join('\n')
    )
    expect(plan.totalTimeMs).toBe(880)
    const lookup = plan.root?.children[0]
    expect(lookup?.selfTimeMs).toBe(570)
    expect(lookup?.timeShare).toBeCloseTo(570 / 880)
    expect(lookup?.details).toContainEqual({ name: 'collectionScans', value: '50000' })
    expect(lookup?.spec).toContain('from: "customers"')
    expect(plan.issues).toEqual(['collectionScan', 'inMemorySort', 'diskUse'])
  })
})

describe('buildExplainPlan — sharded clusters', () => {
  it('puts the plan of each shard under the merge stage', () => {
    const plan = buildExplainPlan(fixture('sharded-find', false), 'executionStats')
    expect(plan.sharded).toBe(true)
    expect(outline(plan.root)).toBe(
      [
        'SHARD_MERGE n=300 docs=5100 keys=100 ms=25',
        '  SHARDING_FILTER shard=shardA n=200 ms=20',
        '    COLLSCAN n=200 docs=5000 ms=18 !collectionScan',
        '  FETCH shard=shardB n=100 docs=100 ms=6',
        '    SHARDING_FILTER n=100 ms=3',
        '      IXSCAN index=kind_1 n=100 keys=100 ms=2'
      ].join('\n')
    )
    expect(plan.rejectedPlans).toHaveLength(1)
    expect(plan.rejectedPlans[0]).toMatchObject({ stage: 'SHARDING_FILTER', shard: 'shardB' })
  })

  it('puts the merging pipeline on top of each shard pipeline', () => {
    const plan = buildExplainPlan(fixture('sharded-aggregate'), 'executionStats')
    expect(plan).toMatchObject({ sharded: true, engine: 'sbe' })
    expect(outline(plan.root)).toBe(
      [
        '$group',
        '  $mergeCursors',
        '    SHARD_MERGE',
        '      $group shard=shardA n=40 ms=9',
        '        $cursor n=2000 ms=6',
        '          PROJECTION_SIMPLE n=2000 ms=5',
        '            COLLSCAN n=2000 docs=2000 ms=3 !collectionScan',
        '      GROUP shard=shardB n=35 ms=4',
        '        COLLSCAN n=800 docs=800 ms=1'
      ].join('\n')
    )
    expect(plan.root?.children[0]?.children[0]?.details).toEqual([
      { name: 'mergeType', value: 'mongos' }
    ])
  })
})

describe('buildExplainPlan — unknown shapes', () => {
  it('returns an empty plan for outputs without a plan', () => {
    expect(buildExplainPlan({ ok: 1 }, 'executionStats')).toEqual({
      verbosity: 'executionStats',
      engine: 'classic',
      sharded: false,
      root: null,
      rejectedPlans: [],
      rejectedPlansHaveStats: false,
      issues: [],
      totalTimeMs: 0
    })
  })

  it('keeps the totals on the top stage when stages carry no statistics', () => {
    const plan = buildExplainPlan(
      {
        queryPlanner: { winningPlan: { stage: 'COLLSCAN' } },
        executionStats: { nReturned: 4, executionTimeMillis: 2 }
      },
      'executionStats'
    )
    expect(plan.root).toMatchObject({ stage: 'COLLSCAN', nReturned: 4, timeMs: 2 })
  })

  it('stops at the depth limit', () => {
    let deep: Doc = { stage: 'COLLSCAN' }
    for (let i = 0; i < 500; i += 1) deep = { stage: 'LIMIT', inputStage: deep }
    const plan = buildExplainPlan({ queryPlanner: { winningPlan: deep } }, 'executionStats')
    expect(plan.root?.stage).toBe('LIMIT')
  })
})
