import { describe, expect, it } from 'vitest'
import { stageTemplate } from '@shared/aggregation/operators'
import { DEFAULT_AGGREGATION_OPTIONS } from '@shared/types/aggregation'
import { queryToStages } from './open'
import {
  addStage,
  cancelOperation,
  changeOperator,
  completePreview,
  completeRun,
  completeWrite,
  createAggregationTabState,
  createStage,
  enabledStages,
  endsWithWrite,
  fromAggregationTabSnapshot,
  knownTotal,
  moveStage,
  previewKey,
  previewPlan,
  removeStage,
  replaceStages,
  startCount,
  completeCount,
  startPreview,
  startRun,
  toAggregationTabSnapshot,
  updateStage,
  type AggregationTabState
} from './state'

function withStages(...operators: string[]): AggregationTabState {
  return replaceStages(
    createAggregationTabState(),
    operators.map((operator) => createStage(operator))
  )
}

const ids = (state: AggregationTabState): string[] => state.stages.map((s) => s.operator)

describe('stage editing', () => {
  it('adds after the selected stage and selects the new one', () => {
    const state = withStages('$match', '$limit')
    const first = state.stages[0]?.id ?? null
    const next = addStage(state, createStage('$sort'), first)
    expect(ids(next)).toEqual(['$match', '$sort', '$limit'])
    expect(next.selectedStageId).toBe(next.stages[1]?.id)
    expect(ids(addStage(state, createStage('$count')))).toEqual(['$match', '$limit', '$count'])
  })

  it('moves, removes and keeps a selection', () => {
    const state = withStages('$match', '$sort', '$limit')
    const sort = state.stages[1]?.id ?? ''
    expect(ids(moveStage(state, sort, 0))).toEqual(['$sort', '$match', '$limit'])
    expect(ids(moveStage(state, sort, 99))).toEqual(['$match', '$limit', '$sort'])
    expect(moveStage(state, sort, 1)).toBe(state)
    const selected = { ...state, selectedStageId: sort }
    const removed = removeStage(selected, sort)
    expect(ids(removed)).toEqual(['$match', '$limit'])
    expect(removed.selectedStageId).toBe(state.stages[2]?.id)
  })

  it('changes the operator and its template only when the body was untouched', () => {
    const state = withStages('$match')
    const id = state.stages[0]?.id ?? ''
    const changed = changeOperator(state, id, '$limit')
    expect(changed.stages[0]).toMatchObject({ operator: '$limit', body: stageTemplate('$limit') })
    const edited = updateStage(state, id, { body: '{ a: 1 }' })
    expect(changeOperator(edited, id, '$project').stages[0]).toMatchObject({
      operator: '$project',
      body: '{ a: 1 }'
    })
  })

  it('runs only enabled stages and detects a final write stage', () => {
    let state = withStages('$match', '$limit', '$out')
    const limit = state.stages[1]?.id ?? ''
    state = updateStage(state, limit, { enabled: false })
    expect(enabledStages(state.stages).map((s) => s.operator)).toEqual(['$match', '$out'])
    expect(endsWithWrite(enabledStages(state.stages))).toBe(true)
  })
})

describe('previewPlan', () => {
  it('uses the enabled stages before the stage (input) or up to it (output)', () => {
    let state = withStages('$match', '$sort', '$limit')
    const [match, sort, limit] = state.stages.map((s) => s.id)
    state = updateStage(state, sort ?? '', { enabled: false })
    expect(previewPlan(state.stages, match ?? '', 'input')).toEqual({ kind: 'run', stages: [] })
    const output = previewPlan(state.stages, limit ?? '', 'output')
    expect(output?.kind === 'run' && output.stages.map((s) => s.operator)).toEqual([
      '$match',
      '$limit'
    ])
    expect(previewPlan(state.stages, sort ?? '', 'output')).toEqual({
      kind: 'skipped',
      reason: 'disabled'
    })
    expect(previewPlan(state.stages, 'missing', 'output')).toBeNull()
  })

  it('never runs $out or $merge', () => {
    const state = withStages('$match', '$merge')
    const merge = state.stages[1]?.id ?? ''
    expect(previewPlan(state.stages, merge, 'output')).toEqual({ kind: 'skipped', reason: 'write' })
    expect(previewPlan(state.stages, merge, 'input')?.kind).toBe('run')
  })

  it('keys previews by stages, size and options', () => {
    const stages = [{ operator: '$limit', body: '1' }]
    const options = { readPreference: null, timeoutMs: '' }
    expect(previewKey(stages, 3, options)).toBe(previewKey([...stages], 3, options))
    expect(previewKey(stages, 3, options)).not.toBe(previewKey(stages, 5, options))
    const collated = {
      ...options,
      options: { ...DEFAULT_AGGREGATION_OPTIONS, collation: '{ locale: "en" }' }
    }
    expect(previewKey(stages, 3, collated)).not.toBe(previewKey(stages, 3, options))
  })
})

describe('operations', () => {
  const stages = [{ operator: '$match', body: '{}' }]
  const result = {
    documents: [{ a: 1 }],
    firstIndex: 0,
    hasMore: false,
    durationMs: 3,
    stages,
    page: 0,
    pageSize: 10
  }

  it('ignores superseded and cancelled responses', () => {
    const running = startRun(createAggregationTabState(), 'op1', {
      stages,
      page: 0,
      pageSize: 10,
      write: false
    })
    expect(completeRun(running, 'other', result)).toBe(running)
    const done = completeRun(running, 'op1', result)
    expect(done.run).toMatchObject({ status: 'done', result })
    expect(done.tree.expanded.has('0')).toBe(true)
    expect(done.pageSize).toBe(result.pageSize)
    const cancelled = cancelOperation(running, 'run', 'op1')
    expect(cancelled.run.status).toBe('cancelled')
    expect(completeRun(cancelled, 'op1', result)).toBe(cancelled)
  })

  it('records the outcome of a write run', () => {
    const running = startRun(createAggregationTabState(), 'w', {
      stages,
      page: 0,
      pageSize: 10,
      write: true
    })
    const done = completeWrite(running, 'w', { target: 'db.out', durationMs: 5 })
    expect(done.run).toMatchObject({ status: 'done', result: null, written: { target: 'db.out' } })
  })

  it('knows the total of the shown pipeline only', () => {
    const shown = completeRun(
      startRun(createAggregationTabState(), 'r', { stages, page: 0, pageSize: 10, write: false }),
      'r',
      result
    )
    const counted = completeCount(startCount(shown, 'c', stages), 'c', 42)
    expect(knownTotal(counted)).toBe(42)
    const other = completeCount(
      startCount(shown, 'c2', [{ operator: '$limit', body: '1' }]),
      'c2',
      1
    )
    expect(knownTotal(other)).toBeNull()
  })

  it('stores previews by key', () => {
    const running = startPreview(createAggregationTabState(), 'p', 'key')
    const done = completePreview(running, 'p', [{ a: 1 }], 2)
    expect(done.preview).toMatchObject({ status: 'done', key: 'key', documents: [{ a: 1 }] })
    expect(completePreview(running, 'other', [], 1)).toBe(running)
  })
})

describe('snapshots', () => {
  it('round-trips the pipeline and choices, never results', () => {
    let state = withStages('$match', '$limit')
    const limit = state.stages[1]?.id ?? ''
    state = updateStage(state, limit, { enabled: false, name: 'Top 20', body: '20' })
    state = {
      ...state,
      selectedStageId: limit,
      previewSize: 10,
      previewSide: 'input',
      options: { ...DEFAULT_AGGREGATION_OPTIONS, allowDiskUse: false, hint: 'status_1' }
    }
    const snapshot = JSON.parse(JSON.stringify(toAggregationTabSnapshot(state))) as unknown
    const restored = fromAggregationTabSnapshot(snapshot)
    expect(
      restored.stages.map(({ operator, body, enabled, name }) => ({
        operator,
        body,
        enabled,
        name
      }))
    ).toEqual(
      state.stages.map(({ operator, body, enabled, name }) => ({ operator, body, enabled, name }))
    )
    expect(restored.selectedStageId).toBe(restored.stages[1]?.id)
    expect(restored).toMatchObject({ previewSize: 10, previewSide: 'input', run: { result: null } })
    expect(restored.options).toEqual(state.options)
  })

  it('keeps the chart settings, and gives old tabs the default ones', () => {
    const state = createAggregationTabState()
    const chart = { ...state.chart, type: 'heatmap' as const, timeZone: 'utc' as const }
    const snapshot = JSON.parse(
      JSON.stringify(toAggregationTabSnapshot({ ...state, resultTab: 'chart', chart }))
    ) as unknown
    const restored = fromAggregationTabSnapshot(snapshot)
    expect(restored.chart).toEqual(chart)
    expect(restored.resultTab).toBe('chart')
    expect(fromAggregationTabSnapshot({ stages: [] }).chart).toEqual(state.chart)
  })

  it('drops invalid values one by one', () => {
    const restored = fromAggregationTabSnapshot({
      stages: [{ operator: 'nope', body: '{}' }, { operator: '$limit', body: 5 }, 'x'],
      previewSize: 7,
      readPreference: 'fastest'
    })
    expect(restored.stages).toEqual([
      expect.objectContaining({ operator: '$limit', body: '', enabled: true })
    ])
    expect(restored.previewSize).toBe(3)
    expect(restored.readPreference).toBeNull()
    expect(fromAggregationTabSnapshot(null).stages).toEqual([])
    // Snapshots from before the Options panel keep the defaults.
    expect(restored.options).toEqual(DEFAULT_AGGREGATION_OPTIONS)
    expect(
      fromAggregationTabSnapshot({ options: { allowDiskUse: 'no', collation: 5 } }).options
    ).toEqual(DEFAULT_AGGREGATION_OPTIONS)
  })
})

describe('queryToStages', () => {
  it('maps the query fields to stages in find order', () => {
    expect(
      queryToStages({
        filter: '{ status: "A" }',
        projection: '{ total: 1 }',
        sort: '{ date: -1 }',
        skip: '10',
        limit: '5'
      })
    ).toEqual([
      { operator: '$match', body: '{ status: "A" }' },
      { operator: '$sort', body: '{ date: -1 }' },
      { operator: '$skip', body: '10' },
      { operator: '$limit', body: '5' },
      { operator: '$project', body: '{ total: 1 }' }
    ])
  })

  it('keeps an empty $match for an empty query', () => {
    expect(
      queryToStages({ filter: ' ', projection: '{}', sort: '', skip: '0', limit: '' })
    ).toEqual([{ operator: '$match', body: '{}' }])
  })
})
