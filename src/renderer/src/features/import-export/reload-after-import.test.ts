import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobInfo } from '@shared/types/import-export'
import type { QueryText } from '@shared/types/query'
import { editDocument, EMPTY_PENDING } from '../documents/pending-changes'
import { updateDocumentsTab, useDocumentsStore } from '../documents/store'
import { runFind } from '../query/actions'
import { updateQueryTab, useQueryStore } from '../query/store'
import { useTabsStore } from '../tabs/store'
import type { Tab } from '../tabs/types'
import { importedTabs, reloadAfterImport } from './reload-after-import'

vi.mock('../query/actions', () => ({
  runFind: vi.fn(() => Promise.resolve({ status: 'done' }))
}))

const query: QueryText = { filter: '{}', projection: '', sort: '', skip: 0, limit: 0 }

function job(patch: Partial<JobInfo> = {}): JobInfo {
  return {
    id: 'j1',
    kind: 'import',
    format: 'ndjson',
    connectionId: 'c1',
    namespaces: ['shop.users'],
    namespaceCount: 1,
    sourceKind: 'file',
    target: 'users.ndjson',
    state: 'done',
    startedAt: '2026-12-17T10:00:00.000Z',
    progress: { documents: 3, bytes: 10, docsPerSecond: 0 },
    ...patch
  }
}

const queryTab = (id: string, collection = 'users', connectionId = 'c1'): Tab => ({
  id,
  kind: 'query',
  connectionId,
  database: 'shop',
  collection,
  readOnly: false
})

function showPage(tabId: string, status: 'done' | 'running' = 'done'): void {
  updateQueryTab(tabId, (s) => ({
    ...s,
    find: {
      status,
      operationId: 'op',
      error: null,
      request: { query, page: 1, pageSize: 20 },
      result: {
        documents: [],
        firstIndex: 20,
        hasMore: true,
        durationMs: 1,
        query,
        page: 1,
        pageSize: 20
      }
    }
  }))
}

describe('reload after import', () => {
  beforeEach(() => {
    useQueryStore.setState({ tabs: {} })
    useDocumentsStore.setState({ tabs: {} })
  })
  afterEach(() => vi.clearAllMocks())

  it('finds the query tabs of the imported collection on the same connection', () => {
    const tabs = [
      queryTab('a'),
      queryTab('b', 'orders'),
      queryTab('c', 'users', 'c2'),
      { ...queryTab('d'), kind: 'indexes' } as Tab,
      queryTab('e')
    ]
    expect(importedTabs(job(), tabs).map((t) => t.id)).toEqual(['a', 'e'])
    expect(importedTabs(job({ kind: 'export' }), tabs)).toEqual([])
  })

  it('reads the shown page again without counting, skipping busy tabs and pending edits', () => {
    useTabsStore.setState({
      tabs: [queryTab('shown'), queryTab('busy'), queryTab('pending'), queryTab('empty')]
    })
    showPage('shown')
    showPage('busy', 'running')
    showPage('pending')
    const doc = { _id: 'x', n: 1 }
    updateDocumentsTab('pending', (s) => ({
      ...s,
      pending: editDocument(EMPTY_PENDING, 'x', doc, (d) => ({ ...d, n: 2 }))
    }))

    reloadAfterImport(job({ state: 'done' }))

    expect(runFind).toHaveBeenCalledTimes(1)
    expect(runFind).toHaveBeenCalledWith(
      'shown',
      { connectionId: 'c1', database: 'shop', collection: 'users' },
      query,
      1,
      20,
      { forgetCount: true }
    )
  })
})
