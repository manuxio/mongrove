import { ObjectId } from 'bson'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toIpc } from '@shared/bson-serialize'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import type { QueryText } from '@shared/types/query'
import { getAggregationTab, updateAggregationTab } from '../aggregation/store'
import { getDocumentsTab, selectionFor, setSelection } from '../documents/store'
import { recordHistory } from '../history/record'
import { getQueryTab, updateQueryTab } from '../query/store'
import { refreshAggregationTab, refreshQueryTab } from './refresh-runs'

vi.mock('../history/record', () => ({
  recordHistory: vi.fn(() => Promise.resolve()),
  consumeSkipRecord: vi.fn(() => false)
}))

const target = { connectionId: 'c1', database: 'shop', collection: 'orders' }
const query: QueryText = { filter: '{}', projection: '', sort: '{ _id: -1 }', skip: 0, limit: 0 }
const a = { _id: new ObjectId('64b000000000000000000001'), n: 1 }
const b = { _id: new ObjectId('64b000000000000000000002'), n: 2 }
const c = { _id: new ObjectId('64b000000000000000000003'), n: 3 }
const fresh = { _id: new ObjectId('64b000000000000000000009'), n: 9 }

function pageResponse(documents: unknown[]): unknown {
  return { documents: toIpc(documents), firstIndex: 100, hasMore: true, durationMs: 4 }
}

describe('auto-refresh runs', () => {
  const find = vi.fn()
  const count = vi.fn()
  const aggregate = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('window', {
      api: {
        query: { find, count, cancel: vi.fn(() => Promise.resolve()) },
        aggregation: { aggregate, count, cancel: vi.fn(() => Promise.resolve()) }
      }
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  function showQueryPage(tabId: string): void {
    updateQueryTab(tabId, (s) => ({
      ...s,
      pageSize: 50,
      viewMode: 'table',
      find: {
        status: 'done',
        operationId: 'op0',
        error: null,
        request: { query, page: 2, pageSize: 50 },
        result: {
          documents: [a, b, c],
          firstIndex: 100,
          hasMore: true,
          durationMs: 3,
          query,
          page: 2,
          pageSize: 50
        }
      },
      tree: { expanded: new Set(['0', '2']), selectedId: '1' }
    }))
  }

  it('reads the same page again, keeping view, tree and selection, without history or count', async () => {
    const tabId = 'q-keep'
    showQueryPage(tabId)
    const before = getQueryTab(tabId).find.result
    setSelection(tabId, before, { selected: new Set([0, 2]), anchor: 0 })
    find.mockResolvedValue(pageResponse([fresh, a, b]))

    const outcome = await refreshQueryTab(tabId, target)

    expect(outcome).toEqual({ status: 'done' })
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ query, page: 2, pageSize: 50 }))
    const state = getQueryTab(tabId)
    expect(state.viewMode).toBe('table')
    expect(state.find.status).toBe('done')
    expect(state.find.result?.page).toBe(2)
    expect(state.find.result?.pageSize).toBe(50)
    expect(state.find.result?.silent).toBe(true)
    expect(state.find.result?.documents).toHaveLength(3)
    // `a` moved from 0 to 1, `c` is gone; the selected row `1` (b) is now `2`.
    expect([...state.tree.expanded]).toEqual(['1'])
    expect(state.tree.selectedId).toBe('2')
    // The selection follows `a`; `c` dropped out.
    const selection = selectionFor(getDocumentsTab(tabId), state.find.result)
    expect([...selection.selected]).toEqual([1])
    expect(count).not.toHaveBeenCalled()
    expect(recordHistory).not.toHaveBeenCalled()
  })

  it('keeps the shown result after an error and reports it', async () => {
    const tabId = 'q-error'
    showQueryPage(tabId)
    const before = getQueryTab(tabId).find.result
    find.mockRejectedValue({ code: IPC_ERROR_CODES.internal, message: 'down' })

    const outcome = await refreshQueryTab(tabId, target)

    expect(outcome.status).toBe('error')
    const state = getQueryTab(tabId).find
    expect(state.status).toBe('done')
    expect(state.error).toBeNull()
    expect(state.result).toBe(before)
    expect(recordHistory).not.toHaveBeenCalled()
  })

  it('runs nothing while a run of the user is going on or nothing is shown', async () => {
    const tabId = 'q-busy'
    expect(await refreshQueryTab(tabId, target)).toEqual({ status: 'skipped' })
    showQueryPage(tabId)
    updateQueryTab(tabId, (s) => ({ ...s, find: { ...s.find, status: 'running' } }))
    expect(await refreshQueryTab(tabId, target)).toEqual({ status: 'skipped' })
    expect(find).not.toHaveBeenCalled()
  })

  it('reads the shown page of a pipeline again, keeping the tree, and keeps it after an error', async () => {
    const tabId = 'a-keep'
    const stages = [{ operator: '$match', body: '{}' }]
    updateAggregationTab(tabId, (s) => ({
      ...s,
      run: {
        status: 'done',
        operationId: 'op0',
        error: null,
        request: { stages, page: 1, pageSize: 20, write: false },
        result: {
          documents: [a, b],
          firstIndex: 20,
          hasMore: true,
          durationMs: 2,
          stages,
          page: 1,
          pageSize: 20
        },
        written: null
      },
      tree: { expanded: new Set(['1']), selectedId: null }
    }))
    aggregate.mockResolvedValue(pageResponse([b, fresh]))

    expect(await refreshAggregationTab(tabId, target)).toEqual({ status: 'done' })
    const state = getAggregationTab(tabId)
    expect(aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ stages, page: 1, pageSize: 20 })
    )
    expect(state.run.result?.page).toBe(1)
    expect([...state.tree.expanded]).toEqual(['0'])

    const shown = state.run.result
    aggregate.mockRejectedValue({ code: IPC_ERROR_CODES.internal, message: 'down' })
    expect((await refreshAggregationTab(tabId, target)).status).toBe('error')
    expect(getAggregationTab(tabId).run.status).toBe('done')
    expect(getAggregationTab(tabId).run.result).toBe(shown)
    expect(recordHistory).not.toHaveBeenCalled()
  })
})
