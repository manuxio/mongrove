import { describe, expect, it } from 'vitest'
import { GridFsLinks, isLinkToken, type GridFsLinkTarget } from './gridfs-links'

const target = (overrides: Partial<GridFsLinkTarget> = {}): GridFsLinkTarget => ({
  kind: 'media',
  connectionId: 'c1',
  database: 'db',
  bucket: 'fs',
  fileId: 1,
  owner: 'desktop',
  ...overrides
})

function clock(): { now: () => number; advance: (ms: number) => void } {
  let t = 1_000_000
  return { now: () => t, advance: (ms) => (t += ms) }
}

describe('GridFsLinks', () => {
  it('creates unguessable base64url tokens', () => {
    const links = new GridFsLinks()
    const a = links.create(target())
    const b = links.create(target())
    expect(isLinkToken(a)).toBe(true)
    expect(a).not.toBe(b)
    expect(links.use(a)).toMatchObject({ fileId: 1 })
    expect(links.use('x'.repeat(43))).toBeUndefined()
    expect(links.use('../../etc/passwd')).toBeUndefined()
  })

  it('expires media links after the idle time, extended by each use', () => {
    const c = clock()
    const links = new GridFsLinks({ idleMs: 1000, now: c.now })
    const token = links.create(target())
    c.advance(900)
    expect(links.use(token)).toBeDefined()
    c.advance(900)
    expect(links.use(token)).toBeDefined()
    c.advance(1001)
    expect(links.use(token)).toBeUndefined()
    expect(links.size).toBe(0)
  })

  it('uses upload links once, never as media', () => {
    const c = clock()
    const links = new GridFsLinks({ uploadMs: 500, now: c.now })
    const upload = links.create(target({ kind: 'upload', fileId: null }))
    expect(links.use(upload)).toBeUndefined()
    expect(links.take(upload)).toMatchObject({ kind: 'upload' })
    expect(links.take(upload)).toBeUndefined()
    const late = links.create(target({ kind: 'upload', fileId: null }))
    c.advance(501)
    expect(links.take(late)).toBeUndefined()
    const media = links.create(target())
    expect(links.take(media)).toBeUndefined()
  })

  it('drops the least recently used links past its capacity', () => {
    const links = new GridFsLinks({ capacity: 2 })
    const first = links.create(target({ fileId: 1 }))
    const second = links.create(target({ fileId: 2 }))
    links.use(first)
    links.create(target({ fileId: 3 }))
    expect(links.peek(first)).toBeDefined()
    expect(links.peek(second)).toBeUndefined()
    expect(links.size).toBe(2)
  })

  it('forgets the links of a session', () => {
    const links = new GridFsLinks()
    const mine = links.create(target({ owner: 'alice', sessionId: 's1' }))
    const other = links.create(target({ owner: 'alice', sessionId: 's2' }))
    links.forget((t) => t.sessionId === 's1')
    expect(links.peek(mine)).toBeUndefined()
    expect(links.peek(other)).toBeDefined()
  })
})
