import { describe, expect, it } from 'vitest'
import type { IncomingMessage } from 'node:http'
import {
  SECURE_SESSION_COOKIE,
  SESSION_COOKIE,
  SessionStore,
  type Session,
  type SessionBackend,
  type SessionEndReason
} from './session-store'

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

  it('reads its cookie: __Host-mongrove_sid with Secure cookies, ignoring the other name', () => {
    const request = (cookie: string): IncomingMessage =>
      ({ headers: { cookie } }) as unknown as IncomingMessage
    const plain = new SessionStore()
    const secure = new SessionStore({ cookieSecure: true })
    expect(plain.cookieName).toBe(SESSION_COOKIE)
    expect(secure.cookieName).toBe(SECURE_SESSION_COOKIE)
    expect(plain.idOf(request('mongrove_sid=a; __Host-mongrove_sid=b'))).toBe('a')
    expect(secure.idOf(request('mongrove_sid=a; __Host-mongrove_sid=b'))).toBe('b')
    expect(secure.idOf(request('mongrove_sid=a'))).toBeUndefined()
  })

  it('checks a cached session against the shared backend again after a few seconds', async () => {
    const stored = new Map<string, Session>()
    const backend: SessionBackend = {
      save: (session) => {
        stored.set(session.id, structuredClone(session))
        return Promise.resolve()
      },
      load: (id) => Promise.resolve(stored.get(id) && structuredClone(stored.get(id))),
      touch: () => Promise.resolve(),
      remove: (id) => {
        stored.delete(id)
        return Promise.resolve()
      },
      removeOf: () => Promise.resolve(0),
      existing: (ids) =>
        Promise.resolve(
          new Map(
            ids.flatMap((id) => (stored.has(id) ? [[id, stored.get(id)?.lastSeenAt ?? 0]] : []))
          )
        ),
      setOpenConnection: () => Promise.resolve(),
      openConnections: () => Promise.resolve([])
    }
    let now = 1_000_000
    const store = new SessionStore({ backend, now: () => now, recheckMs: 5000 })
    const ended: SessionEndReason[] = []
    store.onEnd((_session, reason) => ended.push(reason))
    const session = await store.create(user)
    // Signed out on another replica: still cached here until the next check.
    stored.delete(session.id)
    now += 1000
    expect(await store.get(session.id)).toBeDefined()
    now += 4000
    expect(await store.get(session.id)).toBeUndefined()
    expect(ended).toEqual(['signedOut'])
  })
})
