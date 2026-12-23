import { describe, expect, it, vi } from 'vitest'
import { toIpc } from '@shared/bson-serialize'
import type { FindResponse } from '@shared/types/query'
import { readBudget, readPage, type PageSoFar } from './read-page'

const MB = 1024 * 1024
const group = (n: string, more?: 'next' | 'limit', bytes = 1): FindResponse => ({
  documents: toIpc([{ n }]),
  firstIndex: 0,
  hasMore: more !== undefined,
  durationMs: 5,
  bytes,
  ...(more ? { more } : {})
})

describe('readBudget', () => {
  it('is one step, or the steps already agreed to', () => {
    expect(readBudget(16)).toBe(16 * MB)
    expect(readBudget(16, 15 * MB)).toBe(16 * MB)
    expect(readBudget(16, 40 * MB)).toBe(48 * MB)
  })
})

describe('readPage', () => {
  it('adds every group and marks the page partial when the limit stopped it', async () => {
    const pages: PageSoFar[] = []
    const next = vi.fn<() => Promise<FindResponse>>().mockResolvedValueOnce(group('b', 'limit', 2))
    await readPage({
      operationId: 'op',
      first: () => Promise.resolve(group('a', 'next')),
      next,
      apply: (page) => pages.push(page) > 0
    })
    expect(pages.map((p) => [p.documents, p.partial, p.loadingBy, p.appended])).toEqual([
      [[{ n: 'a' }], true, 'op', undefined],
      [[{ n: 'a' }, { n: 'b' }], true, undefined, true]
    ])
    expect(pages[1]?.bytes).toBe(2)
  })

  it('goes on from the loaded part', async () => {
    const pages: PageSoFar[] = []
    await readPage({
      operationId: 'op',
      first: () => Promise.resolve({ ...group('c'), firstIndex: 52 }),
      next: () => Promise.reject(new Error('not expected')),
      base: { documents: [{ n: 'a' }], firstIndex: 50, hasMore: true, durationMs: 10, bytes: 7 },
      apply: (page) => pages.push(page) > 0
    })
    expect(pages).toEqual([
      {
        documents: [{ n: 'a' }, { n: 'c' }],
        firstIndex: 50,
        hasMore: false,
        durationMs: 15,
        bytes: 8,
        appended: true
      }
    ])
  })

  it('stops asking once superseded', async () => {
    const next = vi.fn<() => Promise<FindResponse>>()
    const applied = await readPage({
      operationId: 'op',
      first: () => Promise.resolve(group('a', 'next')),
      next,
      apply: () => false
    })
    expect(applied).toBe(false)
    expect(next).not.toHaveBeenCalled()
  })
})
