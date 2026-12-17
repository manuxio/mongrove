import { ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import type { ChangeRow } from '@shared/bulk/builder'
import {
  batchSizeOf,
  computedPaths,
  currentChange,
  editorReducer,
  hasUnsavedInput,
  initialEditorState,
  selectionFilterText,
  type EditorAction,
  type EditorState
} from './editor-reducer'

const ids = (): (() => string) => {
  let n = 0
  return () => `r${++n}`
}

const start = (overrides: Partial<Parameters<typeof initialEditorState>[0]> = {}): EditorState =>
  initialEditorState({
    kind: 'update',
    queryFilter: "{ status: 'pending' }",
    selection: [],
    scope: 'filter',
    firstRowId: 'r0',
    ...overrides
  })

const run = (state: EditorState, ...actions: EditorAction[]): EditorState =>
  actions.reduce(editorReducer, state)

const setRow = (id: string, patch: Partial<ChangeRow>): EditorAction => ({
  type: 'updateRow',
  id,
  update: (row) => ({ ...row, ...patch })
})

describe('initialEditorState', () => {
  it('starts on the tab query with one empty row', () => {
    const state = start()
    expect(state.filter).toBe("{ status: 'pending' }")
    expect(state.scope).toBe('filter')
    expect(state.selectionFilter).toBeNull()
    expect(state.rows.map((row) => row.id)).toEqual(['r0'])
    expect(state.mode).toBe('builder')
  })

  it('starts on the selection when asked and there is one', () => {
    const id = new ObjectId('6b22e098bc6122ba495757f6')
    const state = start({ selection: [id, 2], scope: 'selection' })
    expect(state.scope).toBe('selection')
    expect(state.filter).toBe(selectionFilterText([id, 2]))
    expect(state.filter).toContain('ObjectId("6b22e098bc6122ba495757f6")')
    expect(state.filter).toContain('$in')
  })

  it('falls back to the filter scope without a selection', () => {
    expect(start({ scope: 'selection' }).scope).toBe('filter')
  })
})

describe('editorReducer', () => {
  it('switches scope and keeps the typed query filter', () => {
    let state = start({ selection: [1, 2] })
    state = run(
      state,
      { type: 'setFilter', filter: '{ a: 1 }' },
      { type: 'setScope', scope: 'selection' }
    )
    expect(state.filter).toBe(selectionFilterText([1, 2]))
    state = run(state, { type: 'setScope', scope: 'filter' })
    expect(state.filter).toBe('{ a: 1 }')
  })

  it('ignores the selection scope without a selection', () => {
    const state = start()
    expect(run(state, { type: 'setScope', scope: 'selection' })).toBe(state)
  })

  it('adds, moves and removes rows', () => {
    let state = run(
      start(),
      { type: 'addRow', id: 'a', op: 'inc', field: 'qty' },
      { type: 'addRow', id: 'b' }
    )
    expect(state.rows.map((row) => row.id)).toEqual(['r0', 'a', 'b'])
    expect(state.rows[1]?.op).toBe('inc')
    state = run(state, { type: 'moveRow', id: 'b', by: -1 })
    expect(state.rows.map((row) => row.id)).toEqual(['r0', 'b', 'a'])
    // Out of range moves change nothing.
    expect(run(state, { type: 'moveRow', id: 'r0', by: -1 }).rows).toBe(state.rows)
    state = run(state, { type: 'removeRow', id: 'r0' })
    expect(state.rows.map((row) => row.id)).toEqual(['b', 'a'])
  })

  it('stores the run options', () => {
    const state = run(
      start(),
      { type: 'setBackup', on: true },
      { type: 'setBatched', on: true },
      { type: 'setBatchSize', text: '250' },
      { type: 'setTyped', text: 'orders' },
      { type: 'setSampleOrder', order: 'random' }
    )
    expect(state).toMatchObject({
      backup: true,
      batched: true,
      batchSize: '250',
      typed: 'orders',
      sampleOrder: 'random'
    })
  })
})

describe('Builder | Code round trip', () => {
  it('goes to code with the compiled update and back to the same rows', () => {
    let state = run(
      start(),
      setRow('r0', { field: 'status', value: { type: 'string', text: 'shipped' } }),
      { type: 'addRow', id: 'a', op: 'inc', field: 'qty' },
      setRow('a', { value: { type: 'int32', text: '2' } }),
      { type: 'setMode', mode: 'code', newId: ids() }
    )
    expect(state.mode).toBe('code')
    expect(state.code).toContain('$set')
    expect(state.code).toContain('$inc')
    const code = state.code
    state = run(state, { type: 'setMode', mode: 'builder', newId: ids() })
    expect(state.mode).toBe('builder')
    expect(state.rows.map((row) => [row.field, row.op])).toEqual([
      ['status', 'set'],
      ['qty', 'inc']
    ])
    expect(currentChange(state)).toMatchObject({ ok: true, text: code })
  })

  it('stays on Code with a note when the code cannot be shown as rows', () => {
    let state = run(start(), { type: 'setMode', mode: 'code', newId: ids() })
    state = run(
      state,
      { type: 'setCode', code: '{ $bit: { a: { and: 1 } } }' },
      { type: 'setMode', mode: 'builder', newId: ids() }
    )
    expect(state.mode).toBe('code')
    expect(state.modeNote?.code).toBe('bulk:builder.notRepresentable.operator')
    // Editing the code clears the note.
    expect(run(state, { type: 'setCode', code: '{}' }).modeNote).toBeNull()
  })

  it('refuses invalid code', () => {
    const state = run(
      start(),
      { type: 'setMode', mode: 'code', newId: ids() },
      { type: 'setCode', code: '{ $set: ' },
      { type: 'setMode', mode: 'builder', newId: ids() }
    )
    expect(state.mode).toBe('code')
    expect(state.modeNote?.code).toBe('bulk:builder.notRepresentable.invalid')
  })

  it('goes back to the builder from empty code', () => {
    const state = run(
      start(),
      { type: 'setMode', mode: 'code', newId: ids() },
      { type: 'setMode', mode: 'builder', newId: ids() }
    )
    expect(state.mode).toBe('builder')
  })
})

describe('currentChange', () => {
  it('reports builder problems', () => {
    const change = currentChange(start())
    expect(change.ok).toBe(false)
    if (!change.ok) expect(change.builder?.ok).toBe(false)
  })

  it('reports code parse errors', () => {
    const state = run(
      start(),
      { type: 'setMode', mode: 'code', newId: ids() },
      { type: 'setCode', code: '{ status: 1 }' }
    )
    const change = currentChange(state)
    expect(change.ok).toBe(false)
    if (!change.ok) expect(change.code?.ok).toBe(false)
  })

  it('gives a pipeline when a row computes its value', () => {
    const state = run(
      start(),
      setRow('r0', {
        field: 'label',
        op: 'compute',
        compute: { ...start().rows[0]!.compute, template: 'copy', source: 'name' }
      })
    )
    expect(currentChange(state)).toMatchObject({ ok: true, kind: 'pipeline' })
    expect(computedPaths(state)).toEqual(['label'])
  })
})

describe('computedPaths', () => {
  it('lists the computed paths of pipeline code, not literals', () => {
    const state = run(
      start(),
      { type: 'setMode', mode: 'code', newId: ids() },
      {
        type: 'setCode',
        code: "[{ $set: { total: { $multiply: ['$price', '$qty'] }, flag: { $literal: true } } }]"
      }
    )
    expect(computedPaths(state)).toEqual(['total'])
  })

  it('is empty for deletes and plain operators', () => {
    expect(computedPaths(start({ kind: 'delete' }))).toEqual([])
    expect(computedPaths(start())).toEqual([])
  })
})

describe('batchSizeOf', () => {
  it.each([
    ['1000', 1000],
    [' 5 ', 5],
    ['0', null],
    ['1.5', null],
    ['abc', null],
    ['100001', null]
  ])('%s → %s', (text, expected) => {
    expect(batchSizeOf(text)).toBe(expected)
  })
})

describe('hasUnsavedInput', () => {
  it('is false for an untouched editor and for views (sample order, mode switch)', () => {
    const initial = start()
    expect(hasUnsavedInput(initial, initial)).toBe(false)
    const viewed = run(
      initial,
      { type: 'setSampleOrder', order: 'random' },
      { type: 'setMode', mode: 'code', newId: ids() },
      { type: 'setMode', mode: 'builder', newId: ids() }
    )
    expect(hasUnsavedInput(initial, viewed)).toBe(false)
  })

  it('is true once the filter, a change, the code or a run option is edited', () => {
    const initial = start()
    expect(hasUnsavedInput(initial, run(initial, { type: 'setFilter', filter: '{ a: 1 }' }))).toBe(
      true
    )
    expect(hasUnsavedInput(initial, run(initial, setRow('r0', { field: 'status' })))).toBe(true)
    expect(hasUnsavedInput(initial, run(initial, { type: 'setCode', code: '{ $set: {} }' }))).toBe(
      true
    )
    expect(hasUnsavedInput(initial, run(initial, { type: 'setBackup', on: true }))).toBe(true)
    expect(hasUnsavedInput(initial, run(initial, { type: 'setTyped', text: 'or' }))).toBe(true)
  })

  it('is false again when the edit is undone', () => {
    const initial = start()
    const back = run(
      initial,
      { type: 'setFilter', filter: '{ a: 1 }' },
      { type: 'setFilter', filter: initial.filter }
    )
    expect(hasUnsavedInput(initial, back)).toBe(false)
  })
})
