/**
 * The plan tree as visible rows (top stage first, inputs below) and its keyboard navigation
 * (WAI-ARIA tree pattern). Pure, so it is unit-tested without React.
 */
import type { ExplainPlanNode } from '@shared/types/explain'

export interface PlanRow {
  node: ExplainPlanNode
  /** 1-based, as aria-level. */
  level: number
  parentId: string | null
  /** Position among its siblings (1-based) and number of siblings, for aria-posinset/setsize. */
  position: number
  siblings: number
  expandable: boolean
  /**
   * Visual column. A stage's inputs are indented under it, except a single unlabelled input
   * (one input in a pipeline, the input of a $facet next to its branches), which continues
   * the stage's column. aria-level keeps the real depth.
   */
  indent: number
  /** Drawn in its parent's column (else it branches off to the right). */
  chained: boolean
  /** Columns of connector lines passing through this row from a stage above to its inputs. */
  guides: number[]
  /** A connector line starts at this stage and goes down to one of its visible inputs. */
  lineBelow: boolean
}

/** Column of each input: labelled inputs (branches, shards) and multiple inputs indent. */
function childIndents(node: ExplainPlanNode, indent: number): number[] {
  const unlabelled = node.children.filter((child) => !child.branch && !child.shard)
  if (node.children.length === 1) return [indent]
  return node.children.map((child) =>
    unlabelled.length === 1 && child === unlabelled[0] ? indent : indent + 1
  )
}

/** Visible rows: every stage, except the inputs of collapsed stages. */
export function planRows(root: ExplainPlanNode | null, collapsed: ReadonlySet<string>): PlanRow[] {
  const rows: PlanRow[] = []
  const visit = (
    node: ExplainPlanNode,
    level: number,
    parentId: string | null,
    position: number,
    siblings: number,
    indent: number,
    chained: boolean
  ): void => {
    const expandable = node.children.length > 0
    const row: PlanRow = {
      node,
      level,
      parentId,
      position,
      siblings,
      expandable,
      indent,
      chained,
      guides: [],
      lineBelow: false
    }
    rows.push(row)
    if (!expandable || collapsed.has(node.id)) return
    const start = rows.length - 1
    const indents = childIndents(node, indent)
    const childRows: number[] = []
    node.children.forEach((child, index) => {
      const childIndent = indents[index] ?? indent + 1
      childRows.push(rows.length)
      visit(
        child,
        level + 1,
        node.id,
        index + 1,
        node.children.length,
        childIndent,
        childIndent === indent
      )
    })
    // The line runs in this stage's column from it down to its last input; the inputs draw
    // their own joint, so it passes through every row in between.
    const last = childRows[childRows.length - 1] ?? start
    row.lineBelow = last > start
    for (let i = start + 1; i < last; i += 1) rows[i]?.guides.push(indent)
  }
  if (root) visit(root, 1, null, 1, 1, 0, false)
  return rows
}

export interface PlanNavState {
  focusedId: string | null
  collapsed: ReadonlySet<string>
}

export const PLAN_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'] as const
export type PlanKey = (typeof PLAN_KEYS)[number]

export function isPlanKey(key: string): key is PlanKey {
  return (PLAN_KEYS as readonly string[]).includes(key)
}

function toggled(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}

/** Expands or collapses one stage. */
export function toggleStage(state: PlanNavState, id: string): PlanNavState {
  return { ...state, collapsed: toggled(state.collapsed, id) }
}

/**
 * ↑/↓ move between visible stages, → expands (or moves to the first input), ← collapses (or
 * moves to the stage it feeds), Home/End jump to the first/last visible stage.
 */
export function navigatePlan(
  rows: readonly PlanRow[],
  state: PlanNavState,
  key: PlanKey
): PlanNavState {
  if (rows.length === 0) return state
  const index = rows.findIndex((row) => row.node.id === state.focusedId)
  const current = index >= 0 ? rows[index] : undefined
  const focus = (row: PlanRow | undefined): PlanNavState =>
    row ? { ...state, focusedId: row.node.id } : state
  if (!current) return focus(key === 'End' ? rows[rows.length - 1] : rows[0])
  switch (key) {
    case 'Home':
      return focus(rows[0])
    case 'End':
      return focus(rows[rows.length - 1])
    case 'ArrowDown':
      return focus(rows[Math.min(index + 1, rows.length - 1)])
    case 'ArrowUp':
      return focus(rows[Math.max(index - 1, 0)])
    case 'ArrowRight':
      if (!current.expandable) return state
      if (state.collapsed.has(current.node.id)) return toggleStage(state, current.node.id)
      return focus(rows[index + 1])
    case 'ArrowLeft':
      if (current.expandable && !state.collapsed.has(current.node.id)) {
        return toggleStage(state, current.node.id)
      }
      return current.parentId === null
        ? state
        : focus(rows.find((row) => row.node.id === current.parentId))
  }
}
