import { describe, expect, it } from 'vitest'
import { SessionStore, type SessionEndReason } from './session-store'

const user = { sub: 'bob', name: 'Bob', isAdmin: false }

function clockStore(options: { idleMs: number; absoluteMs: number }): {
  store: SessionStore
  advance: (ms: number) => void
} {
  let now = 1_000_000
  const store = new SessionStore({ ...options, now: () => now })
  return { store, advance: (ms) => (now += ms) }
}

describe('SessionStore', () => {
  it('creates 256-bit random ids and finds sessions by id', async () => {
    const store = new SessionStore()
    const a = await store.create(user)
    const b = await store.create(user)
    expect(a.id).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a.id).not.toBe(b.id)
    expect((await store.get(a.id))?.user).toEqual(user)
    expect(await store.get('nope')).toBeUndefined()
    expect(await store.get(undefined)).toBeUndefined()
  })

  it('expires after the idle timeout unless touched', async () => {
    const { store, advance } = clockStore({ idleMs: 1000, absoluteMs: 10_000 })
    const ended: SessionEndReason[] = []
    store.onEnd((_session, reason) => ended.push(reason))
    const session = await store.create(user)
    advance(900)
    expect(await store.touch(session.id)).toBeDefined()
    advance(900)
    expect(await store.get(session.id)).toBeDefined()
    advance(200)
    expect(await store.get(session.id)).toBeUndefined()
    expect(ended).toEqual(['expired'])
  })

  it('expires after the absolute timeout even when active', async () => {
    const { store, advance } = clockStore({ idleMs: 1000, absoluteMs: 2500 })
    const session = await store.create(user)
    for (let i = 0; i < 4; i++) {
      advance(600)
      await store.touch(session.id)
    }
    advance(200)
    expect(await store.get(session.id)).toBeUndefined()
  })

  it('sweeps expired sessions and reports sign-outs', async () => {
    const { store, advance } = clockStore({ idleMs: 1000, absoluteMs: 10_000 })
    const ended: string[] = []
    store.onEnd((session, reason) => ended.push(`${session.user.sub}:${reason}`))
    const a = await store.create(user)
    await store.create({ ...user, sub: 'carol' })
    await store.destroy(a.id)
    await store.destroy(a.id)
    advance(1000)
    await store.sweep()
    expect(ended).toEqual(['bob:signedOut', 'carol:expired'])
    expect(store.size).toBe(0)
  })
})
