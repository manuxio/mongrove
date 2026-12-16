import { ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import {
  applySearch,
  clickRow,
  createGridFsTabState,
  fileKey,
  fromGridFsTabSnapshot,
  goToPage,
  keepOnPage,
  setPageSize,
  toGridFsTabSnapshot,
  toggleAllChecked,
  toggleChecked,
  toggleSort
} from './state'

const keys = ['a', 'b', 'c', 'd']

describe('GridFS tab state', () => {
  it('keys ids by their canonical EJSON, keeping types apart', () => {
    const id = new ObjectId('64b7f0c2a1b2c3d4e5f60718')
    expect(fileKey(id)).toBe('{"$oid":"64b7f0c2a1b2c3d4e5f60718"}')
    expect(fileKey(1)).not.toBe(fileKey('1'))
  })

  it('applies the typed search on the first page with no selection', () => {
    let state = createGridFsTabState(20)
    state = { ...state, page: 3, checked: ['a'], draft: { ...state.draft, filename: 'x' } }
    const next = applySearch(state)
    expect(next).toMatchObject({ page: 0, checked: [], filter: { filename: 'x' } })
    expect(next.reload).toBe(state.reload + 1)
  })

  it('sorts by a column, then reverses it', () => {
    const state = createGridFsTabState()
    expect(state.sort).toEqual({ field: 'uploadDate', direction: -1 })
    const byName = toggleSort(state, 'filename')
    expect(byName.sort).toEqual({ field: 'filename', direction: 1 })
    expect(toggleSort(byName, 'filename').sort).toEqual({ field: 'filename', direction: -1 })
    expect(toggleSort(state, 'uploadDate').sort).toEqual({ field: 'uploadDate', direction: 1 })
  })

  it('changes pages and page size, clearing the selection', () => {
    const state = { ...createGridFsTabState(), checked: ['a'] }
    expect(goToPage(state, 2)).toMatchObject({ page: 2, checked: [] })
    expect(goToPage(state, -1)).toBe(state)
    expect(setPageSize({ ...state, page: 4 }, 100)).toMatchObject({
      page: 0,
      pageSize: 100,
      checked: []
    })
  })

  it('selects rows with click, Ctrl-click, Shift-click and checkboxes', () => {
    let state = clickRow(createGridFsTabState(), 'b', keys, { toggle: false, range: false })
    expect(state).toMatchObject({ focusedKey: 'b', checked: ['b'] })
    state = clickRow(state, 'd', keys, { toggle: true, range: false })
    expect(state).toMatchObject({ focusedKey: 'd', checked: ['b', 'd'] })
    state = clickRow(state, 'a', keys, { toggle: false, range: true })
    expect(state.checked).toEqual(['a', 'b', 'c', 'd'])
    state = toggleChecked(state, 'c', keys)
    expect(state.checked).toEqual(['a', 'b', 'd'])
    expect(toggleAllChecked(state, keys).checked).toEqual(keys)
    expect(toggleAllChecked(toggleAllChecked(state, keys), keys).checked).toEqual([])
  })

  it('drops the selection of files no longer on the page', () => {
    const state = { ...createGridFsTabState(), focusedKey: 'x', checked: ['a', 'x'] }
    expect(keepOnPage(state, keys)).toMatchObject({ focusedKey: null, checked: ['a'] })
    const kept = { ...state, focusedKey: 'a', checked: ['a'] }
    expect(keepOnPage(kept, keys)).toBe(kept)
  })

  it('round-trips the search, sort and page size through a snapshot', () => {
    const state = {
      ...createGridFsTabState(),
      draft: {
        filename: 'call',
        filenameMode: 'regex' as const,
        query: '{ "metadata.customerId": 1 }',
        uploadedWithinDays: 7
      },
      sort: { field: 'length' as const, direction: 1 as const },
      pageSize: 100,
      page: 3
    }
    const restored = fromGridFsTabSnapshot(JSON.parse(JSON.stringify(toGridFsTabSnapshot(state))))
    expect(restored).toMatchObject({
      draft: state.draft,
      filter: state.draft,
      sort: state.sort,
      pageSize: 100,
      page: 0
    })
  })

  it('falls back to defaults for invalid snapshots', () => {
    const fallback = createGridFsTabState()
    expect(fromGridFsTabSnapshot(null)).toEqual(fallback)
    expect(
      fromGridFsTabSnapshot({
        filter: { filenameMode: 'glob', uploadedWithinDays: 3, filename: 42 },
        sort: { field: 'md5', direction: 2 },
        pageSize: 7
      })
    ).toEqual(fallback)
  })
})
