import { describe, expect, it } from 'vitest'
import {
  guardCommand,
  guardServiceProvider,
  hasWriteStage,
  ShellLockedError,
  ShellNewConnectionError,
  type GuardState
} from './read-only-guard'

/** A cursor that records the time limit set on it. */
class FakeCursor {
  limits: number[] = []
  readonly client = { password: 'pw' }

  maxTimeMS(value: number): this {
    this.limits.push(value)
    return this
  }
}

interface Call {
  method: string
  args: unknown[]
}

/**
 * A fake service provider: every method records its arguments; the cursor methods return a
 * fake cursor, the others a plain value.
 */
const SECRET_SYMBOL = Symbol('secret')

class FakeProvider {
  calls: Call[] = []
  cursors: FakeCursor[] = []
  readonly name = 'fake'
  readonly platform = 'CLI'
  readonly mongoClient = { options: { tls: true, serverApi: { version: '1' }, password: 'pw' } }
  readonly currentClientOptions = { auth: { password: 'pw' } }
  readonly uri = 'mongodb://localhost'
  readonly _secret = 'pw'
  readonly [SECRET_SYMBOL] = this.mongoClient

  private record(method: string, args: unknown[]): void {
    this.calls.push({ method, args: [...args] })
  }

  private cursor(): FakeCursor {
    const cursor = new FakeCursor()
    this.cursors.push(cursor)
    return cursor
  }

  find(...args: unknown[]): FakeCursor {
    this.record('find', args)
    return this.cursor()
  }

  aggregate(...args: unknown[]): FakeCursor {
    this.record('aggregate', args)
    return this.cursor()
  }

  aggregateDb(...args: unknown[]): FakeCursor {
    this.record('aggregateDb', args)
    return this.cursor()
  }

  count(...args: unknown[]): number {
    this.record('count', args)
    return 1
  }

  countDocuments(...args: unknown[]): number {
    this.record('countDocuments', args)
    return 1
  }

  distinct(...args: unknown[]): unknown[] {
    this.record('distinct', args)
    return []
  }

  estimatedDocumentCount(...args: unknown[]): number {
    this.record('estimatedDocumentCount', args)
    return 1
  }

  runCommand(...args: unknown[]): unknown {
    this.record('runCommand', args)
    return { ok: 1 }
  }

  runCommandWithCheck(...args: unknown[]): unknown {
    this.record('runCommandWithCheck', args)
    return { ok: 1 }
  }

  runCursorCommand(...args: unknown[]): FakeCursor {
    this.record('runCursorCommand', args)
    return this.cursor()
  }

  insertOne(...args: unknown[]): unknown {
    this.record('insertOne', args)
    return { acknowledged: true }
  }

  deleteMany(...args: unknown[]): unknown {
    this.record('deleteMany', args)
    return { deletedCount: 0 }
  }

  dropDatabase(...args: unknown[]): unknown {
    this.record('dropDatabase', args)
    return { ok: 1 }
  }

  renameCollection(...args: unknown[]): unknown {
    this.record('renameCollection', args)
    return { ok: 1 }
  }

  /** Not in the guard's list: caught by the write-like name pattern. */
  insertSomethingNew(...args: unknown[]): unknown {
    this.record('insertSomethingNew', args)
    return { ok: 1 }
  }

  createView(...args: unknown[]): unknown {
    this.record('createView', args)
    return { ok: 1 }
  }

  getRawClient(): unknown {
    this.record('getRawClient', [])
    return this.mongoClient
  }

  createClientEncryption(): unknown {
    return this.mongoClient
  }

  getNewConnection(...args: unknown[]): Promise<FakeProvider> {
    this.record('getNewConnection', args)
    return Promise.resolve(new FakeProvider())
  }

  listDatabases(...args: unknown[]): unknown {
    this.record('listDatabases', args)
    return { databases: [] }
  }
}

const LOCKED: GuardState = { readOnly: true, timeLimitMs: 120_000, allowNewConnections: true }
const OPEN: GuardState = { readOnly: false, timeLimitMs: 120_000, allowNewConnections: true }

function setup(initial: GuardState): {
  fake: FakeProvider
  sp: FakeProvider
  state: { current: GuardState }
} {
  const fake = new FakeProvider()
  const state = { current: initial }
  const sp = guardServiceProvider(fake, () => state.current)
  return { fake, sp, state }
}

function lastArgs(fake: FakeProvider): unknown[] {
  const call = fake.calls.at(-1)
  if (!call) throw new Error('no call recorded')
  return call.args
}

describe('guardServiceProvider: write methods', () => {
  it('refuses write methods and write-like names only when read-only', () => {
    const { fake, sp } = setup(LOCKED)
    expect(() => sp.insertOne('db', 'c', {})).toThrow(ShellLockedError)
    expect(() => sp.deleteMany('db', 'c', {})).toThrow(ShellLockedError)
    expect(() => sp.dropDatabase('db')).toThrow(ShellLockedError)
    expect(() => sp.renameCollection('db', 'a', 'b')).toThrow(ShellLockedError)
    expect(() => sp.insertSomethingNew()).toThrow(ShellLockedError)
    expect(() => sp.createView()).toThrow(ShellLockedError)
    expect(fake.calls).toEqual([])

    const open = setup(OPEN)
    expect(open.sp.insertOne('db', 'c', { a: 1 })).toEqual({ acknowledged: true })
    open.sp.deleteMany('db', 'c', {})
    open.sp.dropDatabase('db')
    open.sp.insertSomethingNew()
    expect(open.fake.calls.map((call) => call.method)).toEqual([
      'insertOne',
      'deleteMany',
      'dropDatabase',
      'insertSomethingNew'
    ])
  })

  it('names the refused operation in the error', () => {
    const { sp } = setup(LOCKED)
    expect(() => sp.deleteMany('db', 'c', {})).toThrow(
      'This connection is locked: unlock editing to write (deleteMany)'
    )
    try {
      sp.insertOne('db', 'c', {})
    } catch (error) {
      expect(error).toBeInstanceOf(ShellLockedError)
      expect((error as ShellLockedError).operation).toBe('insertOne')
    }
  })

  it('lets reads through', () => {
    const { fake, sp } = setup(LOCKED)
    expect(sp.listDatabases('admin')).toEqual({ databases: [] })
    expect(fake.calls.map((call) => call.method)).toEqual(['listDatabases'])
  })
})

describe('guardServiceProvider: commands', () => {
  it('passes read commands and adds maxTimeMS to find/aggregate/count/distinct', () => {
    const { fake, sp } = setup(LOCKED)
    sp.runCommand('db', { ping: 1 })
    expect(lastArgs(fake)[1]).toEqual({ ping: 1 })
    sp.runCommand('db', { find: 'c', filter: {} })
    expect(lastArgs(fake)[1]).toEqual({ find: 'c', filter: {}, maxTimeMS: 120_000 })
    sp.runCommand('db', { aggregate: 'c', pipeline: [], cursor: {} })
    expect(lastArgs(fake)[1]).toEqual({
      aggregate: 'c',
      pipeline: [],
      cursor: {},
      maxTimeMS: 120_000
    })
    sp.runCommandWithCheck('db', { count: 'c' })
    expect(lastArgs(fake)[1]).toEqual({ count: 'c', maxTimeMS: 120_000 })
    sp.runCursorCommand('db', { distinct: 'c', key: 'a' })
    expect(lastArgs(fake)[1]).toEqual({ distinct: 'c', key: 'a', maxTimeMS: 120_000 })
    sp.runCommand('db', { listCollections: 1 })
    expect(lastArgs(fake)[1]).toEqual({ listCollections: 1 })
  })

  it('keeps a maxTimeMS set by the code', () => {
    const { fake, sp } = setup(LOCKED)
    sp.runCommand('db', { find: 'c', maxTimeMS: 5 })
    expect(lastArgs(fake)[1]).toEqual({ find: 'c', maxTimeMS: 5 })
  })

  it('refuses write and unknown commands, whatever their case', () => {
    const { fake, sp } = setup(LOCKED)
    for (const spec of [
      { insert: 'c', documents: [] },
      { delete: 'c', deletes: [] },
      { DROP: 'c' },
      { dropDatabase: 1 },
      { DropIndexes: 'c', index: '*' },
      { shutdown: 1 },
      { somethingNew: 1 },
      {}
    ]) {
      expect(() => sp.runCommand('db', spec)).toThrow(ShellLockedError)
    }
    expect(() => sp.runCommandWithCheck('db', { update: 'c' })).toThrow(ShellLockedError)
    expect(() => sp.runCursorCommand('db', { insert: 'c' })).toThrow(ShellLockedError)
    expect(fake.calls).toEqual([])
  })

  it('accepts read commands whatever their case', () => {
    const { fake, sp } = setup(LOCKED)
    sp.runCommand('db', { ServerStatus: 1 })
    sp.runCommand('db', { FIND: 'c' })
    expect(fake.calls).toHaveLength(2)
    expect(lastArgs(fake)[1]).toEqual({ FIND: 'c', maxTimeMS: 120_000 })
  })

  it('refuses an aggregate command with $out or $merge', () => {
    const { sp } = setup(LOCKED)
    expect(() =>
      sp.runCommand('db', { aggregate: 'c', pipeline: [{ $match: {} }, { $out: 'x' }] })
    ).toThrow('$out/$merge')
    expect(() =>
      sp.runCommand('db', { aggregate: 1, pipeline: [{ $merge: { into: 'x' } }] })
    ).toThrow(ShellLockedError)
  })

  it('refuses explain of an aggregate with $out, allows a plain explain', () => {
    const { fake, sp } = setup(LOCKED)
    expect(() =>
      sp.runCommand('db', {
        explain: { aggregate: 'c', pipeline: [{ $out: 'x' }], cursor: {} },
        verbosity: 'executionStats'
      })
    ).toThrow(ShellLockedError)
    sp.runCommand('db', { explain: { find: 'c', filter: {} } })
    expect(fake.calls).toHaveLength(1)
  })

  it('lets every command through when not read-only', () => {
    const { fake, sp } = setup(OPEN)
    sp.runCommand('db', { drop: 'c' })
    sp.runCommand('db', { find: 'c' })
    expect(fake.calls.map((call) => call.args[1])).toEqual([{ drop: 'c' }, { find: 'c' }])
  })
})

describe('guardServiceProvider: pipelines', () => {
  it('refuses aggregate / aggregateDb with $out or $merge', () => {
    const { fake, sp } = setup(LOCKED)
    expect(() => sp.aggregate('db', 'c', [{ $out: 'x' }], {})).toThrow(ShellLockedError)
    expect(() => sp.aggregateDb('db', [{ $merge: { into: 'x' } }], {})).toThrow(ShellLockedError)
    expect(fake.calls).toEqual([])
  })

  it('refuses the explain of an aggregate with $out (it goes through aggregate)', () => {
    const { sp } = setup(LOCKED)
    expect(() => sp.aggregate('db', 'c', [{ $out: 'x' }], { explain: 'executionStats' })).toThrow(
      ShellLockedError
    )
  })

  it('allows pipelines with $out when not read-only', () => {
    const { fake, sp } = setup(OPEN)
    sp.aggregate('db', 'c', [{ $out: 'x' }], {})
    expect(fake.calls).toHaveLength(1)
  })
})

describe('guardServiceProvider: new connections', () => {
  it('never hands out the raw client, only the options shell-api reads', () => {
    for (const state of [LOCKED, OPEN, { ...OPEN, allowNewConnections: false }]) {
      const { sp } = setup(state)
      expect(sp.getRawClient()).toEqual({
        options: { tls: true, serverApi: { version: '1' } }
      })
    }
  })

  it('guards the providers of new connections like the first one', async () => {
    const { sp, state } = setup(OPEN)
    const created = await sp.getNewConnection('mongodb://x')
    expect(created.mongoClient).toBeUndefined()
    created.insertOne('db', 'c', {})
    state.current = LOCKED
    expect(() => created.insertOne('db', 'c', {})).toThrow(ShellLockedError)
  })

  it('refuses getNewConnection when new connections are not allowed', () => {
    const { fake, sp } = setup({ ...OPEN, allowNewConnections: false })
    expect(() => sp.getNewConnection('mongodb://x')).toThrow(ShellNewConnectionError)
    expect(fake.calls).toEqual([])
  })
})

describe('guardServiceProvider: driver internals', () => {
  it('hides the client, the client options, underscore members and symbol keys', () => {
    for (const state of [LOCKED, OPEN]) {
      const { sp } = setup(state)
      const raw = sp as unknown as Record<string | symbol, unknown>
      expect(raw['mongoClient']).toBeUndefined()
      expect(raw['currentClientOptions']).toBeUndefined()
      expect(raw['uri']).toBeUndefined()
      expect(raw['_secret']).toBeUndefined()
      expect(raw[SECRET_SYMBOL]).toBeUndefined()
      expect(raw['name']).toBeUndefined()
      expect(raw['constructor']).toBeUndefined()
      expect(raw['createClientEncryption']).toBeUndefined()
      expect('mongoClient' in sp).toBe(false)
      expect(Reflect.ownKeys(sp)).toEqual(['platform'])
      expect(Object.getOwnPropertyDescriptor(sp, 'mongoClient')).toBeUndefined()
      expect(Object.getOwnPropertySymbols(sp)).toEqual([])
      expect(Object.getPrototypeOf(sp)).toBeNull()
      expect(raw['platform']).toBe('CLI')
    }
  })

  it('refuses changes to the provider', () => {
    const { sp } = setup(OPEN)
    expect(() => {
      ;(sp as unknown as Record<string, unknown>)['insertOne'] = () => 'patched'
    }).toThrow(TypeError)
    expect(() => {
      Object.setPrototypeOf(sp, {})
    }).toThrow(TypeError)
  })

  it('shields the driver objects the methods return', () => {
    const { fake, sp } = setup(OPEN)
    const cursor = sp.find('db', 'c', {}) as unknown as Record<string, unknown>
    expect(cursor['client']).toBeUndefined()
    expect(cursor['limits']).toEqual([])
    expect(fake.cursors[0]).not.toBe(cursor)
  })

  it('a prototype method called on the guard cannot reach the client', () => {
    const { sp } = setup(OPEN)
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with the guard as `this` on purpose
    expect(Reflect.apply(FakeProvider.prototype.getRawClient, sp, [])).toBeUndefined()
  })
})

describe('guardServiceProvider: time limit', () => {
  it('adds maxTimeMS to count/countDocuments/distinct/estimatedDocumentCount options', () => {
    const { fake, sp } = setup(LOCKED)
    sp.count('db', 'c', {}, { limit: 1 })
    expect(lastArgs(fake)[3]).toEqual({ limit: 1, maxTimeMS: 120_000 })
    sp.countDocuments('db', 'c', {})
    expect(lastArgs(fake)).toEqual(['db', 'c', {}, { maxTimeMS: 120_000 }])
    sp.distinct('db', 'c', 'a')
    expect(lastArgs(fake)).toEqual(['db', 'c', 'a', undefined, { maxTimeMS: 120_000 }])
    sp.estimatedDocumentCount('db', 'c')
    expect(lastArgs(fake)).toEqual(['db', 'c', { maxTimeMS: 120_000 }])
  })

  it('keeps a maxTimeMS already in the options', () => {
    const { fake, sp } = setup(LOCKED)
    sp.countDocuments('db', 'c', {}, { maxTimeMS: 7 })
    expect(lastArgs(fake)[3]).toEqual({ maxTimeMS: 7 })
    sp.distinct('db', 'c', 'a', {}, { maxTimeMS: 9 })
    expect(lastArgs(fake)[4]).toEqual({ maxTimeMS: 9 })
  })

  it('sets the limit on find/aggregate/aggregateDb cursors', () => {
    const { fake, sp } = setup(LOCKED)
    const found = sp.find('db', 'c', {}, {})
    const aggregated = sp.aggregate('db', 'c', [{ $match: {} }], {})
    const dbAggregated = sp.aggregateDb('db', [{ $currentOp: {} }])
    expect(found.limits).toEqual([120_000])
    expect(aggregated.limits).toEqual([120_000])
    expect(dbAggregated.limits).toEqual([120_000])
    // The options are not changed: a later cursor.maxTimeMS() in the code replaces the limit.
    expect(lastArgs(fake)).toEqual(['db', [{ $currentOp: {} }]])
  })

  it('does not set the cursor limit when the options carry maxTimeMS', () => {
    const { sp } = setup(LOCKED)
    expect(sp.find('db', 'c', {}, { maxTimeMS: 5 }).limits).toEqual([])
    expect(sp.aggregate('db', 'c', [], { maxTimeMS: 5 }).limits).toEqual([])
    expect(sp.aggregateDb('db', [], { maxTimeMS: 5 }).limits).toEqual([])
  })

  it('adds no limit when timeLimitMs is 0', () => {
    const { fake, sp } = setup({ ...LOCKED, timeLimitMs: 0 })
    expect(sp.find('db', 'c', {}, {}).limits).toEqual([])
    sp.countDocuments('db', 'c', {})
    expect(lastArgs(fake)).toEqual(['db', 'c', {}])
    sp.runCommand('db', { find: 'c' })
    expect(lastArgs(fake)[1]).toEqual({ find: 'c' })
  })

  it('adds no limit when not read-only', () => {
    const { fake, sp } = setup(OPEN)
    expect(sp.find('db', 'c', {}, {}).limits).toEqual([])
    sp.countDocuments('db', 'c', {})
    expect(lastArgs(fake)).toEqual(['db', 'c', {}])
  })
})

describe('guardServiceProvider: state', () => {
  it('reads the state on every call, so changes apply at the next call', () => {
    const { fake, sp, state } = setup(OPEN)
    sp.insertOne('db', 'c', {})
    state.current = LOCKED
    expect(() => sp.insertOne('db', 'c', {})).toThrow(ShellLockedError)
    // A method fetched before the change is still guarded with the new state.
    const insert = sp.insertOne.bind(sp)
    state.current = OPEN
    insert('db', 'c', {})
    state.current = { ...LOCKED, timeLimitMs: 50 }
    expect(sp.find('db', 'c', {}, {}).limits).toEqual([50])
    state.current = { ...OPEN, allowNewConnections: false }
    expect(() => sp.getNewConnection('x')).toThrow(ShellNewConnectionError)
    expect(fake.calls.map((call) => call.method)).toEqual(['insertOne', 'insertOne', 'find'])
  })
})

describe('helpers', () => {
  it('hasWriteStage', () => {
    expect(hasWriteStage([{ $match: {} }])).toBe(false)
    expect(hasWriteStage([{ $match: {} }, { $out: 'x' }])).toBe(true)
    expect(hasWriteStage([{ $merge: 'x' }])).toBe(true)
    expect(hasWriteStage('nope')).toBe(false)
    expect(hasWriteStage(undefined)).toBe(false)
  })

  it('guardCommand returns the spec unchanged when not read-only', () => {
    const spec = { drop: 'c' }
    expect(guardCommand(spec, OPEN)).toBe(spec)
    expect(() => guardCommand('ping', LOCKED)).toThrow(ShellLockedError)
  })
})
