import { Int32, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  childRowId,
  documentLabel,
  documentRoots,
  flattenTree,
  navigateTree,
  PATH_SEPARATOR,
  toggleExpanded,
  type TreeNavState
} from './tree-model'

const OID = '6ad1f7c68521dcc8bb4ad981'
const doc = {
  _id: new ObjectId(OID),
  customerId: new Int32(10482),
  caller: { number: '+39 02 1234', country: 'IT' },
  legs: [{ to: 'a' }, { to: 'b' }, { to: 'c' }]
}
const roots = documentRoots([doc, { _id: 'second' }], 1)

describe('documentLabel', () => {
  it('shows the number and a compact _id', () => {
    expect(documentLabel(doc, 1)).toBe(`(1) { _id: ${OID} }`)
    expect(documentLabel({ a: 1 }, 7)).toBe('(7)')
    expect(documentLabel({ _id: 'x'.repeat(100) }, 2)).toMatch(/^\(2\) \{ _id: x{40}… \}$/)
  })
})

describe('flattenTree', () => {
  it('shows only roots when nothing is expanded', () => {
    const rows = flattenTree(roots, new Set())
    expect(rows.map((r) => r.id)).toEqual(['0', '1'])
    expect(rows[0]).toMatchObject({ isRoot: true, type: 'document', expandable: true, depth: 0 })
  })

  it('walks expanded containers depth-first', () => {
    const callerId = childRowId('0', 'caller')
    const rows = flattenTree(roots, new Set(['0', callerId]))
    expect(rows.map((r) => r.key)).toEqual([
      `(1) { _id: ${OID} }`,
      '_id',
      'customerId',
      'caller',
      'number',
      'country',
      'legs',
      '(2) { _id: second }'
    ])
    const number = rows.find((r) => r.key === 'number')
    expect(number).toMatchObject({
      depth: 2,
      parentId: callerId,
      type: 'string',
      path: ['caller', 'number']
    })
    expect(rows.find((r) => r.key === 'customerId')?.type).toBe('int32')
    expect(rows.find((r) => r.key === 'legs')).toMatchObject({ type: 'array', expandable: true })
  })

  it('marks array elements as indexes', () => {
    const legsId = childRowId('0', 'legs')
    const rows = flattenTree(roots, new Set(['0', legsId]))
    const elements = rows.filter((r) => r.parentId === legsId)
    expect(elements.map((r) => r.key)).toEqual(['0', '1', '2'])
    expect(elements.every((r) => r.isIndex && r.type === 'object')).toBe(true)
    expect(elements[1]?.id).toBe(['0', 'legs', '1'].join(PATH_SEPARATOR))
  })

  it('stays fast with 1000 expanded documents', () => {
    const many = documentRoots(
      Array.from({ length: 1000 }, (_, i) => ({ ...doc, n: i })),
      1
    )
    const expanded = new Set(many.map((_, i) => String(i)))
    const start = performance.now()
    const rows = flattenTree(many, expanded)
    expect(rows).toHaveLength(1000 * 6)
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('toggleExpanded', () => {
  it('adds and removes ids without mutating the input', () => {
    const empty = new Set<string>()
    const one = toggleExpanded(empty, 'a')
    expect([...one]).toEqual(['a'])
    expect(empty.size).toBe(0)
    expect(toggleExpanded(one, 'a').size).toBe(0)
  })
})

describe('navigateTree', () => {
  const expanded = new Set(['0'])
  const rows = flattenTree(roots, expanded)
  const at = (selectedId: string | null): TreeNavState => ({ selectedId, expanded })

  it('moves up and down, clamped', () => {
    expect(navigateTree(rows, at(null), 'ArrowDown').selectedId).toBe('0')
    expect(navigateTree(rows, at('0'), 'ArrowDown').selectedId).toBe(childRowId('0', '_id'))
    expect(navigateTree(rows, at('0'), 'ArrowUp').selectedId).toBe('0')
    expect(navigateTree(rows, at('1'), 'ArrowDown').selectedId).toBe('1')
    expect(navigateTree(rows, at('0'), 'End').selectedId).toBe('1')
    expect(navigateTree(rows, at('1'), 'Home').selectedId).toBe('0')
  })

  it('right expands, then enters the first child', () => {
    const callerId = childRowId('0', 'caller')
    const opened = navigateTree(rows, at(callerId), 'ArrowRight')
    expect(opened.expanded.has(callerId)).toBe(true)
    expect(opened.selectedId).toBe(callerId)
    const rows2 = flattenTree(roots, opened.expanded)
    expect(navigateTree(rows2, opened, 'ArrowRight').selectedId).toBe(
      childRowId(callerId, 'number')
    )
  })

  it('left collapses, then goes to the parent', () => {
    const collapsed = navigateTree(rows, at('0'), 'ArrowLeft')
    expect(collapsed.expanded.has('0')).toBe(false)
    const fromChild = navigateTree(rows, at(childRowId('0', 'customerId')), 'ArrowLeft')
    expect(fromChild.selectedId).toBe('0')
    expect(navigateTree(rows, at('1'), 'ArrowLeft').selectedId).toBe('1')
  })

  it('ignores right on leaves', () => {
    const state = at(childRowId('0', 'customerId'))
    expect(navigateTree(rows, state, 'ArrowRight')).toBe(state)
  })
})
