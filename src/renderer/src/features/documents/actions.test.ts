import { beforeEach, describe, expect, it } from 'vitest'
import { clearLastCommit, dropPending } from './actions'
import { documentKey, editDocument, EMPTY_PENDING } from './pending-changes'
import { EMPTY_TAB_STATE, getDocumentsTab, updateDocumentsTab, useDocumentsStore } from './store'

const TAB = 'tab-1'

beforeEach(() => {
  useDocumentsStore.setState({ tabs: {} })
})

describe('clearLastCommit', () => {
  it('hides the outcome of the last commit', () => {
    const summary = { saved: 1, failed: 0 }
    updateDocumentsTab(TAB, (s) => ({ ...s, lastCommit: summary }))
    clearLastCommit(TAB)
    expect(getDocumentsTab(TAB).lastCommit).toBeNull()
  })

  it('with `only`, leaves a newer outcome alone (timer of an older commit)', () => {
    const older = { saved: 1, failed: 0 }
    const newer = { saved: 2, failed: 0 }
    updateDocumentsTab(TAB, (s) => ({ ...s, lastCommit: newer }))
    clearLastCommit(TAB, older)
    expect(getDocumentsTab(TAB).lastCommit).toBe(newer)
    clearLastCommit(TAB, newer)
    expect(getDocumentsTab(TAB).lastCommit).toBeNull()
  })

  it('does nothing without an outcome', () => {
    updateDocumentsTab(TAB, () => EMPTY_TAB_STATE)
    const before = useDocumentsStore.getState().tabs
    clearLastCommit(TAB)
    expect(useDocumentsStore.getState().tabs).toBe(before)
  })
})

describe('dropPending', () => {
  const doc = { _id: 'a', n: 1 }
  const key = documentKey(doc, 0)
  const equals = (x: unknown, y: unknown): boolean => JSON.stringify(x) === JSON.stringify(y)

  it('hides a partial commit outcome once no document is pending any more', () => {
    const pending = editDocument(EMPTY_PENDING, key, doc, (d) => ({ ...d, n: 2 }), equals)
    updateDocumentsTab(TAB, (s) => ({ ...s, pending, lastCommit: { saved: 1, failed: 1 } }))
    dropPending(TAB, [key])
    expect(getDocumentsTab(TAB).pending.documents).toEqual([])
    expect(getDocumentsTab(TAB).lastCommit).toBeNull()
  })
})
