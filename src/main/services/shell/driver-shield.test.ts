import { describe, expect, it } from 'vitest'
import { isShield, shield, shieldResult, unwrapArgument } from './driver-shield'

const PASSWORD = 'pw-in-clear'
const K_CLIENT: unique symbol = Symbol.for('kClient')

class FakeClient {
  readonly options = { credentials: { password: PASSWORD } }
  writes: string[] = []

  insert(name: string): void {
    this.writes.push(name)
  }
}

class FakeSession {
  readonly id = { id: 'session-id' }
  readonly clientOptions = { auth: { password: PASSWORD } }
  readonly _internal = PASSWORD
  readonly [K_CLIENT]: FakeClient
  #secret = PASSWORD

  constructor(readonly client: FakeClient) {
    this[K_CLIENT] = client
  }

  secretLength(): number {
    return this.#secret.length
  }

  withTransaction(fn: (session: FakeSession) => unknown): unknown {
    return fn(this)
  }

  sameAs(other: unknown): boolean {
    return other === this
  }
}

class FakeCursor {
  readonly resumeToken = { _data: 'token' }
  readonly cursorClient: FakeClient
  readonly batches = [{ operations: [{ a: 1 }] }]

  constructor(client: FakeClient) {
    this.cursorClient = client
  }

  get client(): FakeClient {
    return this.cursorClient
  }

  limit(): this {
    return this
  }

  clone(): FakeCursor {
    return new FakeCursor(this.cursorClient)
  }

  toArray(): Promise<unknown[]> {
    return Promise.resolve([{ _id: 1, a: 1 }])
  }

  startSession(client: FakeClient): FakeSession {
    return new FakeSession(client)
  }
}

describe('shield', () => {
  it('hides the members that lead to the client, symbols and underscore members', () => {
    const session = shield(new FakeSession(new FakeClient())) as unknown as Record<
      string | symbol,
      unknown
    >
    expect(session['client']).toBeUndefined()
    expect(session['clientOptions']).toBeUndefined()
    expect(session['_internal']).toBeUndefined()
    expect(session[K_CLIENT]).toBeUndefined()
    expect(session['constructor']).toBeUndefined()
    expect(Reflect.ownKeys(session)).toEqual(['id'])
    expect(Object.getOwnPropertyDescriptor(session, 'client')).toBeUndefined()
    expect(Object.getPrototypeOf(session)).toBeNull()
    expect('client' in session).toBe(false)
    expect(JSON.stringify(Object.entries(session))).not.toContain(PASSWORD)
  })

  it('keeps the getters of the class from reaching the client', () => {
    const cursor = shield(new FakeCursor(new FakeClient()))
    expect((cursor as unknown as Record<string, unknown>)['client']).toBeUndefined()
    const descriptor = Object.getOwnPropertyDescriptor(FakeCursor.prototype, 'client')
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the shield as `this` on purpose
    expect(Reflect.apply(descriptor?.get ?? (() => 'no getter'), cursor, [])).toBeUndefined()
  })

  it('calls methods on the real object and keeps one identity', () => {
    const raw = new FakeSession(new FakeClient())
    const session = shield(raw)
    expect(session.secretLength()).toBe(PASSWORD.length)
    expect(shield(raw)).toBe(session)
    expect(isShield(session)).toBe(true)
    const cursor = shield(new FakeCursor(new FakeClient()))
    expect(cursor.limit()).toBe(cursor)
    expect(isShield(cursor.clone())).toBe(true)
  })

  it('shields driver objects returned by methods, not documents', async () => {
    const client = new FakeClient()
    const cursor = shield(new FakeCursor(client))
    expect(await cursor.toArray()).toEqual([{ _id: 1, a: 1 }])
    expect(isShield(cursor.startSession(client))).toBe(true)
    expect(cursor.resumeToken).toEqual({ _data: 'token' })
    expect(cursor.batches[0]?.operations).toEqual([{ a: 1 }])
  })

  it('gives callbacks shields and unwraps shields passed back', () => {
    const raw = new FakeSession(new FakeClient())
    const session = shield(raw)
    let seen: unknown = 'not called'
    session.withTransaction((s) => {
      seen = (s as unknown as Record<string, unknown>)['client']
    })
    expect(seen).toBeUndefined()
    expect(session.sameAs(session)).toBe(true)
    expect(unwrapArgument(session)).toBe(raw)
    expect(unwrapArgument({ session, a: 1 })).toEqual({ session: raw, a: 1 })
    const options = { a: 1 }
    expect(unwrapArgument(options)).toBe(options)
  })

  it('refuses changes', () => {
    const client = new FakeClient()
    const session = shield(new FakeSession(client))
    expect(() => {
      ;(session as unknown as Record<string, unknown>)['withTransaction'] = () => client
    }).toThrow(TypeError)
    expect(() => Object.defineProperty(session, 'x', { value: 1 })).toThrow(TypeError)
  })

  it('leaves plain values alone', () => {
    const doc = { _id: 1 }
    expect(shieldResult(doc)).toBe(doc)
    expect(shieldResult(1)).toBe(1)
    const date = new Date()
    expect(shieldResult(date)).toBe(date)
    const bson = { _bsontype: 'ObjectId' }
    expect(shieldResult(bson)).toBe(bson)
  })
})
