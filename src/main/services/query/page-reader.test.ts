import type { Document } from 'bson'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { GROUP_BYTES, IDLE_READ_MS, OpenReads, PageReader } from './page-reader'

const MB = 1024 * 1024
const document = (mb: number): Document => ({ text: 'x'.repeat(mb * MB) })

function cursorOf(documents: Document[]): {
  next: () => Promise<Document | null>
  close: () => Promise<void>
  closed: () => boolean
} {
  const left = [...documents]
  let closed = false
  return {
    next: () => Promise.resolve(left.shift() ?? null),
    close: () => {
      closed = true
      return Promise.resolve()
    },
    closed: () => closed
  }
}

describe('PageReader', () => {
  it('returns a small page in one group', async () => {
    const read = new PageReader(cursorOf([{ a: 1 }, { a: 2 }]), {
      limit: 10,
      probe: true,
      maxBytes: MB
    })
    const group = await read.next()
    expect(group.documents).toEqual([{ a: 1 }, { a: 2 }])
    expect(group).toMatchObject({ hasMore: false })
    expect(group.more).toBeUndefined()
  })

  it('splits a large page into groups, then tells whether a page follows', async () => {
    const documents = Array.from({ length: 7 }, () => document(1))
    const read = new PageReader(cursorOf(documents), { limit: 6, probe: true, maxBytes: 100 * MB })
    const first = await read.next()
    expect(first.more).toBe('next')
    expect(first.documents).toHaveLength(4)
    expect(first.bytes).toBeGreaterThanOrEqual(GROUP_BYTES)
    const second = await read.next()
    expect(second.documents).toHaveLength(2)
    expect(second.hasMore).toBe(true)
    expect(second.more).toBeUndefined()
  })

  it('stops before exceeding maxBytes', async () => {
    const documents = Array.from({ length: 5 }, () => document(1))
    const read = new PageReader(cursorOf(documents), { limit: 5, probe: false, maxBytes: 2.5 * MB })
    const group = await read.next()
    expect(group.documents).toHaveLength(2)
    expect(group.bytes).toBeLessThanOrEqual(2.5 * MB)
    expect(group).toMatchObject({ more: 'limit', hasMore: true })
  })

  it('always returns the first document, however large', async () => {
    const read = new PageReader(cursorOf([document(3), document(3)]), {
      limit: 5,
      probe: false,
      maxBytes: MB
    })
    expect(await read.next()).toMatchObject({ more: 'limit', documents: [document(3)] })
  })
})

describe('OpenReads', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => vi.useRealTimers())

  const options = { limit: 20, probe: false, maxBytes: 100 * MB }

  it('keeps a read open between groups, only for its connection', async () => {
    const cursor = cursorOf([document(4), document(4), document(1)])
    const reads = new OpenReads(() => undefined)
    await reads.start('op', 'c1', new PageReader(cursor, options))
    expect(reads.has('op')).toBe(true)
    await expect(reads.next('op', 'other')).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.cancelled
    })
    await reads.next('op', 'c1')
    expect((await reads.next('op', 'c1')).more).toBeUndefined()
    expect(reads.has('op')).toBe(false)
    expect(cursor.closed()).toBe(true)
  })

  it('closes a read nobody asks about', async () => {
    const cursor = cursorOf([document(4), document(4)])
    const idle = vi.fn()
    const reads = new OpenReads(idle)
    await reads.start('op', 'c1', new PageReader(cursor, options))
    await vi.advanceTimersByTimeAsync(IDLE_READ_MS)
    expect(cursor.closed()).toBe(true)
    expect(idle).toHaveBeenCalledWith('op')
    await expect(reads.next('op', 'c1')).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.cancelled
    })
  })
})
