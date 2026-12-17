import { describe, expect, it } from 'vitest'
import type { ExplainPlanNode } from '@shared/types/explain'
import { isPlanKey, navigatePlan, planRows, toggleStage, type PlanNavState } from './plan-rows'

function node(id: string, children: ExplainPlanNode[] = []): ExplainPlanNode {
  return { id, stage: id.toUpperCase(), details: [], issues: [], children }
}

// merge → (a → a1), b
const tree = node('merge', [node('a', [node('a1')]), node('b')])

describe('planRows', () => {
  it('lists every stage top-down with levels and positions', () => {
    const rows = planRows(tree, new Set())
    expect(rows.map((row) => [row.node.id, row.level, row.position, row.siblings])).toEqual([
      ['merge', 1, 1, 1],
      ['a', 2, 1, 2],
      ['a1', 3, 1, 1],
      ['b', 2, 2, 2]
    ])
    expect(rows.map((row) => row.expandable)).toEqual([true, true, false, false])
    // merge has two inputs: both branch off; a1 is a's only input and stays in a's column.
    expect(rows.map((row) => [row.indent, row.chained, row.lineBelow, row.guides])).toEqual([
      [0, false, true, []],
      [1, false, true, [0]],
      [1, true, false, [0]],
      [1, false, false, []]
    ])
    expect(rows[2]?.parentId).toBe('a')
  })

  it('keeps the input of a $facet in its column, next to the indented branches', () => {
    const branch = (id: string): ExplainPlanNode => ({ ...node(id), branch: id })
    const facet = node('facet', [branch('x'), branch('y'), node('input', [node('cursor')])])
    const rows = planRows(facet, new Set())
    expect(rows.map((row) => [row.node.id, row.indent, row.chained, row.guides])).toEqual([
      ['facet', 0, false, []],
      ['x', 1, false, [0]],
      ['y', 1, false, [0]],
      ['input', 0, true, []],
      ['cursor', 0, true, []]
    ])
  })

  it('hides the inputs of collapsed stages', () => {
    expect(planRows(tree, new Set(['a'])).map((row) => row.node.id)).toEqual(['merge', 'a', 'b'])
    expect(planRows(null, new Set())).toEqual([])
  })
})

describe('navigatePlan', () => {
  const start: PlanNavState = { focusedId: null, collapsed: new Set() }
  const rows = planRows(tree, start.collapsed)

  it('focuses the first stage when nothing is focused', () => {
    expect(navigatePlan(rows, start, 'ArrowDown').focusedId).toBe('merge')
    expect(navigatePlan(rows, start, 'End').focusedId).toBe('b')
  })

  it('moves up, down, home and end', () => {
    const at = (focusedId: string): PlanNavState => ({ ...start, focusedId })
    expect(navigatePlan(rows, at('a'), 'ArrowDown').focusedId).toBe('a1')
    expect(navigatePlan(rows, at('b'), 'ArrowDown').focusedId).toBe('b')
    expect(navigatePlan(rows, at('a1'), 'ArrowUp').focusedId).toBe('a')
    expect(navigatePlan(rows, at('b'), 'Home').focusedId).toBe('merge')
    expect(navigatePlan(rows, at('merge'), 'End').focusedId).toBe('b')
  })

  it('collapses, expands and moves between a stage and its inputs', () => {
    const at: PlanNavState = { ...start, focusedId: 'a' }
    const closed = navigatePlan(rows, at, 'ArrowLeft')
    expect(closed.collapsed.has('a')).toBe(true)
    expect(navigatePlan(planRows(tree, closed.collapsed), closed, 'ArrowLeft').focusedId).toBe(
      'merge'
    )
    const opened = navigatePlan(planRows(tree, closed.collapsed), closed, 'ArrowRight')
    expect(opened.collapsed.has('a')).toBe(false)
    expect(navigatePlan(rows, opened, 'ArrowRight').focusedId).toBe('a1')
    const leaf: PlanNavState = { ...start, focusedId: 'a1' }
    expect(navigatePlan(rows, leaf, 'ArrowRight')).toBe(leaf)
    expect(navigatePlan(rows, leaf, 'ArrowLeft').focusedId).toBe('a')
  })

  it('toggles stages and recognises its keys', () => {
    expect(toggleStage(start, 'a').collapsed.has('a')).toBe(true)
    expect(toggleStage(toggleStage(start, 'a'), 'a').collapsed.has('a')).toBe(false)
    expect(isPlanKey('ArrowLeft')).toBe(true)
    expect(isPlanKey('Enter')).toBe(false)
  })
})
