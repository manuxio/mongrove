import { beforeEach, describe, expect, it } from 'vitest'
import { requestBulk, takeBulkRequest, useBulkRequests } from './bulk-store'

describe('bulk requests', () => {
  beforeEach(() => useBulkRequests.setState({ request: null }))

  it('is taken once by the tab it names', () => {
    requestBulk({ tabId: 't1', kind: 'update', selection: [1], scope: 'selection' })
    expect(takeBulkRequest('t2')).toBeNull()
    expect(takeBulkRequest('t1')).toEqual({
      tabId: 't1',
      kind: 'update',
      selection: [1],
      scope: 'selection'
    })
    expect(takeBulkRequest('t1')).toBeNull()
  })

  it('falls back to the filter scope without a selection', () => {
    requestBulk({ tabId: 't1', kind: 'delete', selection: [], scope: 'selection' })
    expect(takeBulkRequest('t1')?.scope).toBe('filter')
  })

  it('keeps only the latest request', () => {
    requestBulk({ tabId: 't1', kind: 'update', selection: [], scope: 'filter' })
    requestBulk({ tabId: 't2', kind: 'delete', selection: [], scope: 'filter' })
    expect(takeBulkRequest('t1')).toBeNull()
    expect(takeBulkRequest('t2')?.kind).toBe('delete')
  })
})
