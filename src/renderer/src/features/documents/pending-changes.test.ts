import { Int32, ObjectId } from 'bson'
import { describe, expect, it } from 'vitest'
import type { ReplaceResult } from '@shared/types/documents'
import {
  applyCommitResults,
  documentKey,
  editDocument,
  EMPTY_PENDING,
  failAll,
  findPending,
  isMarked,
  markedPaths,
  outcomeError,
  pendingCount,
  removePending,
  type DocumentRecord,
  type PendingState
} from './pending-changes'

/** Structural equality is enough here (the real one compares BSON types). */
const equals = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const set =
  (key: string, value: unknown) =>
  (d: DocumentRecord): DocumentRecord => ({ ...d, [key]: value })

const a: DocumentRecord = { _id: 'a', n: 1 }
const b: DocumentRecord = { _id: 'b', n: 2 }
const keyA = documentKey(a, 0)
const keyB = documentKey(b, 1)

function twoPending(): PendingState {
  let state = editDocument(EMPTY_PENDING, keyA, a, set('n', 10), equals)
  state = editDocument(state, keyB, b, set('n', 20), equals)
  return state
}

describe('documentKey', () => {
  it('uses the canonical EJSON of _id, so types are kept apart', () => {
    const id = new ObjectId()
    expect(documentKey({ _id: id }, 0)).toBe(
      documentKey({ _id: new ObjectId(id.toHexString()) }, 3)
    )
    expect(documentKey({ _id: id.toHexString() }, 0)).not.toBe(documentKey({ _id: id }, 0))
    expect(documentKey({ _id: new Int32(1) }, 0)).not.toBe(documentKey({ _id: 1.5 }, 0))
  })

  it('falls back to the index without _id', () => {
    expect(documentKey({ x: 1 }, 4)).toBe('#4')
  })
})

describe('pending changes', () => {
  it('adds a document on its first edit, keeping the original', () => {
    const state = editDocument(EMPTY_PENDING, keyA, a, set('n', 10), equals)
    expect(pendingCount(state)).toBe(1)
    expect(findPending(state, keyA)).toEqual({
      key: keyA,
      original: a,
      edited: { _id: 'a', n: 10 },
      error: null
    })
  })

  it('applies later edits to the pending version and keeps the first original', () => {
    let state = editDocument(EMPTY_PENDING, keyA, a, set('n', 10), equals)
    const reread = { _id: 'a', n: 99 }
    state = editDocument(state, keyA, reread, set('m', 3), equals)
    expect(findPending(state, keyA)?.edited).toEqual({ _id: 'a', n: 10, m: 3 })
    expect(findPending(state, keyA)?.original).toBe(a)
    expect(pendingCount(state)).toBe(1)
  })

  it('drops a document whose edits bring it back to the original', () => {
    let state = editDocument(EMPTY_PENDING, keyA, a, set('n', 10), equals)
    state = editDocument(state, keyA, a, set('n', 1), equals)
    expect(pendingCount(state)).toBe(0)
  })

  it('returns the same state when the edit changes nothing', () => {
    const state = twoPending()
    expect(editDocument(state, keyA, a, (d) => d, equals)).toBe(state)
  })

  it('clears the error of a document edited again', () => {
    let state = failAll(twoPending(), [keyA], { code: 'x' })
    expect(findPending(state, keyA)?.error).toEqual({ code: 'x' })
    state = editDocument(state, keyA, a, set('n', 11), equals)
    expect(findPending(state, keyA)?.error).toBeNull()
  })

  it('keeps the order of first edit', () => {
    let state = twoPending()
    state = editDocument(state, keyA, a, set('n', 12), equals)
    expect(state.documents.map((d) => d.key)).toEqual([keyA, keyB])
  })

  it('removes documents by key', () => {
    const state = twoPending()
    expect(removePending(state, [keyA]).documents.map((d) => d.key)).toEqual([keyB])
    expect(removePending(state, ['nope'])).toBe(state)
  })
})

describe('commit results', () => {
  it('clears written and unchanged documents and keeps the failed ones with their error', () => {
    const results: ReplaceResult[] = [
      { index: 0, outcome: 'replaced' },
      { index: 1, outcome: 'conflict' }
    ]
    const { state, summary } = applyCommitResults(twoPending(), [keyA, keyB], results)
    expect(summary).toEqual({ saved: 1, failed: 1 })
    expect(state.documents.map((d) => d.key)).toEqual([keyB])
    expect(findPending(state, keyB)?.error).toEqual({ code: 'documents:pending.conflict' })
  })

  it('counts unchanged as saved', () => {
    const results: ReplaceResult[] = [
      { index: 0, outcome: 'unchanged' },
      { index: 1, outcome: 'replaced' }
    ]
    const { state, summary } = applyCommitResults(twoPending(), [keyA, keyB], results)
    expect(summary).toEqual({ saved: 2, failed: 0 })
    expect(pendingCount(state)).toBe(0)
  })

  it('maps outcomes to error codes, keeping the server message', () => {
    expect(outcomeError({ index: 0, outcome: 'replaced' })).toBeNull()
    expect(outcomeError({ index: 0, outcome: 'notFound' })).toEqual({
      code: 'documents:pending.notFound'
    })
    expect(
      outcomeError({
        index: 0,
        outcome: 'error',
        errorCode: 'errors:documents.validationFailed',
        errorMessage: 'Document failed validation'
      })
    ).toEqual({ code: 'errors:documents.validationFailed', message: 'Document failed validation' })
    expect(outcomeError({ index: 0, outcome: 'error' })).toEqual({
      code: 'errors:documents.writeFailed'
    })
  })

  it('keeps documents edited while the commit ran untouched by unknown indexes', () => {
    const { state } = applyCommitResults(twoPending(), [keyA], [{ index: 5, outcome: 'replaced' }])
    expect(pendingCount(state)).toBe(2)
  })

  it('marks every document failed when the request itself failed', () => {
    const state = failAll(twoPending(), [keyA, keyB], { code: 'errors:ipc.unknown' })
    expect(state.documents.every((d) => d.error?.code === 'errors:ipc.unknown')).toBe(true)
  })
})

describe('markers', () => {
  it('marks changed paths, their ancestors and the root', () => {
    const marked = markedPaths([{ path: ['caller', 'number'] }, { path: ['legs', '0'] }])
    expect(isMarked(marked, [])).toBe(true)
    expect(isMarked(marked, ['caller'])).toBe(true)
    expect(isMarked(marked, ['caller', 'number'])).toBe(true)
    expect(isMarked(marked, ['legs', '0'])).toBe(true)
    expect(isMarked(marked, ['caller', 'name'])).toBe(false)
    expect(isMarked(marked, ['legs', '1'])).toBe(false)
  })

  it('marks nothing without changes', () => {
    expect(isMarked(undefined, [])).toBe(false)
    expect(isMarked(markedPaths([]), ['a'])).toBe(false)
  })
})
