/**
 * The stores with two implementations (in memory / data folder, and the shared state
 * database) pass the same contract tests; the shared ones are also tested across two
 * "replicas" (two connections to the same database).
 */
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { CurrentUser } from '@shared/types/auth'
import { AccessStore } from '../access/access-store'
import { LocalUserStore } from '../auth/local/local-user-store'
import {
  AttemptWindow,
  MemoryLockouts,
  type AttemptLimiter,
  type UnknownLockouts
} from '../auth/local/rate-limit'
import { SetupCode, type SetupCodeSource } from '../auth/local/setup-code'
import { SessionStore, type SessionBackend } from '../auth/session-store'
import { McpCredentialStore } from '../mcp/auth/credential-store'
import { aesGcmEncryptor } from '../secrets/aes-gcm-encryptor'
import { FileUploadBlobs, type UploadBlobs } from '../uploads/upload-store'
import { userDirName } from '../users/user-data'
import { FileDocumentBackend, type DocumentBackend } from './document-backend'
import { MIGRATION_ID, migrateFileState } from './migrate'
import { MongoDocumentBackend } from './mongo-documents'
import { MongoAttemptWindow, MongoLockouts } from './mongo-rate-limit'
import { MongoSessionBackend } from './mongo-sessions'
import { MongoSetupCode } from './mongo-setup-code'
import { STATE_COLLECTIONS, type MongoState } from './mongo-state'
import { MongoUploadBlobs } from './mongo-uploads'
import { connectState, freshDatabase, startMongo } from './state-test-support'

let mongo: MongoMemoryServer
const cleanups: Array<() => Promise<void>> = []
const encryptor = aesGcmEncryptor(randomBytes(32))
const BOB: CurrentUser = { sub: 'bob', name: 'Bob', isAdmin: false }
const FAST_SCRYPT = { N: 2 ** 10, r: 8, p: 1 }

beforeAll(async () => {
  mongo = await startMongo()
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

afterAll(async () => {
  await mongo.stop()
})

async function state(database = freshDatabase()): Promise<MongoState> {
  const opened = await connectState(mongo.getUri(), database)
  cleanups.push(() => opened.close())
  return opened
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'mongrove-state-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function clock(): { now: () => number; advance: (ms: number) => void } {
  let at = 1_000_000_000
  return { now: () => at, advance: (ms) => (at += ms) }
}

// ---------------------------------------------------------------------------------------

describe.each([
  ['in memory', (): Promise<undefined> => Promise.resolve(undefined)],
  [
    'MongoDB',
    async (): Promise<SessionBackend> => new MongoSessionBackend(await state(), encryptor)
  ]
])('SessionStore contract (%s)', (_name, backendOf) => {
  it('creates, finds, touches, expires and destroys sessions', async () => {
    const backend = await backendOf()
    const time = clock()
    const store = new SessionStore({
      idleMs: 1000,
      absoluteMs: 10_000,
      now: time.now,
      touchWriteMs: 0,
      ...(backend ? { backend } : {})
    })
    const ended: string[] = []
    store.onEnd((session, reason) => ended.push(`${session.user.sub}:${reason}`))
    const a = await store.create(BOB, ['devs'], { idToken: 'ey.token' })
    expect(a.id).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect((await store.get(a.id))?.idToken).toBe('ey.token')
    time.advance(900)
    expect(await store.touch(a.id)).toBeDefined()
    time.advance(900)
    expect(await store.get(a.id)).toBeDefined()
    time.advance(200)
    expect(await store.get(a.id)).toBeUndefined()
    const b = await store.create({ ...BOB, sub: 'carol' })
    await store.destroy(b.id)
    expect(await store.get(b.id)).toBeUndefined()
    expect(ended).toEqual(['bob:expired', 'carol:signedOut'])
  })

  it('ends every session of a user except one', async () => {
    const backend = await backendOf()
    const store = new SessionStore(backend ? { backend } : {})
    const keep = await store.create(BOB)
    const drop = await store.create(BOB)
    const other = await store.create({ ...BOB, sub: 'carol' })
    expect(await store.endSessionsOf('bob', keep.id)).toBe(1)
    expect(await store.get(drop.id)).toBeUndefined()
    expect(await store.get(keep.id)).toBeDefined()
    expect(await store.get(other.id)).toBeDefined()
  })
})

describe('SessionStore shared by two replicas', () => {
  async function twoStores(): Promise<[SessionStore, SessionStore]> {
    const database = freshDatabase()
    const a = new SessionStore({
      backend: new MongoSessionBackend(await state(database), encryptor)
    })
    const loaded: string[] = []
    const b = new SessionStore({
      backend: new MongoSessionBackend(await state(database), encryptor),
      onLoad: (session) => {
        loaded.push(session.user.sub)
        session.user.isAdmin = true
      }
    })
    return [a, b]
  }

  it('finds on one replica a session created on the other', async () => {
    const [a, b] = await twoStores()
    const session = await a.create(BOB, ['devs'], { idToken: 'ey.secret' })
    const there = await b.touch(session.id)
    expect(there?.user).toMatchObject({ sub: 'bob', isAdmin: true })
    expect(there?.claimGroups).toEqual(['devs'])
    expect(there?.idToken).toBe('ey.secret')
    // The same object for the following requests (sockets share it).
    expect(await b.get(session.id)).toBe(there)
  })

  it('ends on the other replicas a session signed out on one (at the next sweep)', async () => {
    const [a, b] = await twoStores()
    const session = await a.create(BOB)
    await b.get(session.id)
    const ended: string[] = []
    b.onEnd((s, reason) => ended.push(`${s.user.sub}:${reason}`))
    await a.destroy(session.id)
    await b.sweep()
    expect(ended).toEqual(['bob:signedOut'])
    expect(b.size).toBe(0)
    expect(await b.get(session.id)).toBeUndefined()
  })

  it('ends a user’s sessions on every replica', async () => {
    const [a, b] = await twoStores()
    const one = await a.create(BOB)
    const two = await b.create(BOB)
    await a.endSessionsOf('bob')
    await b.sweep()
    expect(await b.get(one.id)).toBeUndefined()
    expect(await b.get(two.id)).toBeUndefined()
  })

  it('remembers the open connections of a session', async () => {
    const [a, b] = await twoStores()
    const session = await a.create(BOB)
    await a.rememberConnection(session.id, 'c1', true)
    await a.rememberConnection(session.id, 'c2', true)
    await a.rememberConnection(session.id, 'c2', false)
    expect(await b.rememberedConnections(session.id)).toEqual(['c1'])
  })

  it('never stores the session id itself', async () => {
    const database = freshDatabase()
    const opened = await state(database)
    const store = new SessionStore({ backend: new MongoSessionBackend(opened, encryptor) })
    const session = await store.create(BOB, [], { idToken: 'ey.secret' })
    const records = await opened.collection(STATE_COLLECTIONS.sessions).find().toArray()
    const text = JSON.stringify(records)
    expect(text).not.toContain(session.id)
    expect(text).not.toContain('ey.secret')
  })
})

// ---------------------------------------------------------------------------------------

describe.each([
  ['in memory', (): Promise<AttemptLimiter> => Promise.resolve(new AttemptWindow(3, 1000))],
  ['MongoDB', async (): Promise<AttemptLimiter> => new MongoAttemptWindow(await state(), 3, 1000)]
])('AttemptLimiter contract (%s)', (_name, create) => {
  it('allows max attempts per window and key', async () => {
    const limiter = await create()
    const results: boolean[] = []
    for (let i = 0; i < 4; i++) results.push(await limiter.take('10.0.0.1', 5000 + i))
    expect(results).toEqual([true, true, true, false])
    expect(await limiter.take('10.0.0.2', 5004)).toBe(true)
    expect(await limiter.take('10.0.0.1', 6001)).toBe(true)
  })

  it('gives back one attempt that succeeded', async () => {
    const limiter = await create()
    for (const at of [5000, 5001, 5001]) expect(await limiter.take('10.0.0.3', at)).toBe(true)
    expect(await limiter.take('10.0.0.3', 5002)).toBe(false)
    await limiter.release('10.0.0.3', 5001)
    expect(await limiter.take('10.0.0.3', 5003)).toBe(true)
    expect(await limiter.take('10.0.0.3', 5004)).toBe(false)
    // Unknown keys and times are ignored.
    await limiter.release('10.0.0.4', 1)
    await limiter.release('10.0.0.3', 1)
    expect(await limiter.take('10.0.0.3', 5005)).toBe(false)
  })
})

describe.each([
  ['in memory', (): Promise<UnknownLockouts> => Promise.resolve(new MemoryLockouts())],
  ['MongoDB', async (): Promise<UnknownLockouts> => new MongoLockouts(await state())]
])('UnknownLockouts contract (%s)', (_name, create) => {
  it('keeps the lockout state of a username', async () => {
    const lockouts = await create()
    expect(await lockouts.get('ghost')).toBeUndefined()
    const lockout = { failedAttempts: 0, lockedUntil: 9_999_999, lockouts: 1 }
    await lockouts.set('ghost', lockout, 1000)
    expect(await lockouts.get('ghost')).toEqual(lockout)
    expect(lockouts.peek('ghost')).toEqual(lockout)
  })
})

describe('Shared attempt counters', () => {
  it('count the attempts of every replica together', async () => {
    const database = freshDatabase()
    const a = new MongoAttemptWindow(await state(database), 2, 10_000)
    const b = new MongoAttemptWindow(await state(database), 2, 10_000)
    expect(await a.take('10.0.0.1', 1)).toBe(true)
    expect(await b.take('10.0.0.1', 2)).toBe(true)
    expect(await a.take('10.0.0.1', 3)).toBe(false)
    expect(await b.take('10.0.0.1', 4)).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------

describe.each([
  [
    'in memory',
    (log: (m: string) => void): Promise<SetupCodeSource> =>
      Promise.resolve(
        new SetupCode({ admin: 'admin', loginUrl: 'http://localhost/auth/login', log })
      )
  ],
  [
    'MongoDB',
    async (log: (m: string) => void): Promise<SetupCodeSource> =>
      new MongoSetupCode(await state(), encryptor, {
        admin: 'admin',
        loginUrl: 'http://localhost/auth/login',
        log
      })
  ]
])('SetupCodeSource contract (%s)', (_name, create) => {
  it('accepts the logged code, and keeps it after wrong ones', async () => {
    const lines: string[] = []
    const code = await create((line) => lines.push(line))
    expect(await code.check('anything')).toBe('wrong')
    code.start()
    await expect.poll(() => code.current()).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    const first = code.current()
    expect(lines.some((line) => line.includes(first))).toBe(true)
    expect(await code.check(first.toLowerCase())).toBe('ok')
    for (let i = 0; i < 10; i++) expect(await code.check('WRONG-WRONG-WRONG')).toBe('wrong')
    expect(await code.check(first)).toBe('ok')
    expect(lines.some((line) => line.includes('10 wrong setup codes'))).toBe(true)
    expect(lines.filter((line) => line.includes(first))).toHaveLength(1)
    await code.invalidate()
    expect(await code.check(first)).not.toBe('ok')
    expect(code.active).toBe(false)
  })
})

describe('Shared setup code', () => {
  it('is the same code on every replica', async () => {
    const database = freshDatabase()
    const options = {
      admin: 'admin',
      loginUrl: 'http://localhost/auth/login',
      log: () => undefined
    }
    const a = new MongoSetupCode(await state(database), encryptor, options)
    const b = new MongoSetupCode(await state(database), encryptor, options)
    a.start()
    b.start()
    await expect.poll(() => a.current()).not.toBe('')
    await expect.poll(() => b.current()).toBe(a.current())
    expect(await b.check(a.current())).toBe('ok')
    a.stop()
    b.stop()
  })
})

// ---------------------------------------------------------------------------------------

describe.each([
  ['data folder', async (): Promise<UploadBlobs> => new FileUploadBlobs(await tempDir())],
  ['MongoDB', async (): Promise<UploadBlobs> => new MongoUploadBlobs(await state())]
])('UploadBlobs contract (%s)', (_name, create) => {
  it('stores, reads and removes payloads', async () => {
    const blobs = await create()
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    expect(await blobs.get(id)).toBeNull()
    const payload = randomBytes(2048)
    await blobs.put(id, payload)
    expect(Buffer.compare((await blobs.get(id)) ?? Buffer.alloc(0), payload)).toBe(0)
    await blobs.remove(id)
    expect(await blobs.get(id)).toBeNull()
  })
})

// ---------------------------------------------------------------------------------------

describe.each([
  ['data folder', async (): Promise<DocumentBackend> => new FileDocumentBackend(await tempDir())],
  ['MongoDB', async (): Promise<DocumentBackend> => MongoDocumentBackend.create(await state())]
])('Stores over a DocumentBackend (%s)', (_name, create) => {
  it('access: a change is read back by a new instance', async () => {
    const documents = await create()
    const a = new AccessStore('unused', new Set(['alice']), new Set(), documents)
    await a.load()
    await a.addUser('bob', 'Bob')
    await a.setAssignment('bob', 'c1', 'read')
    const b = new AccessStore('unused', new Set(['alice']), new Set(), documents)
    await b.load()
    expect(b.accessFor('bob', 'c1')).toBe('read')
  })

  it('local accounts: created, checked and locked', async () => {
    const documents = await create()
    const dir = await tempDir()
    const open = (): LocalUserStore =>
      new LocalUserStore(dir, encryptor, {
        scrypt: FAST_SCRYPT,
        ...(documents.shared ? { documents } : {})
      })
    const store = open()
    await store.load()
    const password = await store.create('dave', 'Dave')
    expect((await store.checkPassword('dave', password)).ok).toBe(true)
    for (let i = 0; i < 5; i++) await store.checkPassword('dave', 'wrong')
    expect(await store.checkPassword('dave', password)).toEqual({
      ok: false,
      reason: 'locked',
      passwordOk: true
    })
    const again = open()
    await again.load()
    expect(again.isLocked('dave')).toBe(true)
  })

  it('MCP credentials: a personal token works for a new instance', async () => {
    const documents = await create()
    const a = new McpCredentialStore('unused', { documents })
    await a.load()
    const { value } = await a.createToken('bob', {
      name: 'cli',
      expiresInDays: 30,
      connectionIds: null,
      readOnly: true
    })
    const b = new McpCredentialStore('unused', { documents })
    await b.load()
    expect(b.authenticate(value, 'http://localhost/mcp')).toMatchObject({ sub: 'bob', kind: 'pat' })
  })
})

describe('Stores shared by two replicas', () => {
  async function twoBackends(): Promise<[MongoDocumentBackend, MongoDocumentBackend]> {
    const database = freshDatabase()
    return [
      MongoDocumentBackend.create(await state(database)),
      MongoDocumentBackend.create(await state(database))
    ]
  }

  it('access: concurrent changes on two replicas are all kept', async () => {
    const [docsA, docsB] = await twoBackends()
    const a = new AccessStore('unused', new Set(), new Set(), docsA)
    const b = new AccessStore('unused', new Set(), new Set(), docsB)
    await Promise.all([a.load(), b.load()])
    await Promise.all([
      a.recordSignIn({ sub: 'bob', name: 'Bob' }),
      b.recordSignIn({ sub: 'carol', name: 'Carol' }),
      a.recordSignIn({ sub: 'dave', name: 'Dave' }),
      b.recordSignIn({ sub: 'erin', name: 'Erin' })
    ])
    const check = new AccessStore('unused', new Set(), new Set(), docsA)
    await check.load()
    expect(check.listUsers().map((u) => u.sub)).toEqual(['bob', 'carol', 'dave', 'erin'])
  })

  it('access: a reload tells whose access changed', async () => {
    const [docsA, docsB] = await twoBackends()
    const a = new AccessStore('unused', new Set(), new Set(), docsA)
    const b = new AccessStore('unused', new Set(), new Set(), docsB)
    await Promise.all([a.load(), b.load()])
    await a.addUser('bob')
    await a.setAssignment('bob', 'c1', 'readwrite')
    const affected: string[] = []
    b.onChange((subs) => affected.push(...subs))
    await b.reload()
    expect(b.accessFor('bob', 'c1')).toBe('readwrite')
    expect(affected).toEqual(['bob'])
  })

  it('local accounts: the lockout counts failures on every replica', async () => {
    const [docsA, docsB] = await twoBackends()
    const a = new LocalUserStore('unused', encryptor, { scrypt: FAST_SCRYPT, documents: docsA })
    const b = new LocalUserStore('unused', encryptor, { scrypt: FAST_SCRYPT, documents: docsB })
    await Promise.all([a.load(), b.load()])
    const password = await a.create('dave', 'Dave')
    for (let i = 0; i < 5; i++) await (i % 2 === 0 ? a : b).checkPassword('dave', 'wrong')
    const locked = { ok: false, reason: 'locked', passwordOk: true }
    expect(await a.checkPassword('dave', password)).toEqual(locked)
    expect(await b.checkPassword('dave', password)).toEqual(locked)
  })

  it('MCP: a code issued on one replica is exchanged once, on another', async () => {
    const [docsA, docsB] = await twoBackends()
    const a = new McpCredentialStore('unused', { documents: docsA })
    const b = new McpCredentialStore('unused', { documents: docsB })
    await Promise.all([a.load(), b.load()])
    const client = await a.registerClient('Agent', ['http://127.0.0.1:9999/cb'])
    const verifier = 'v'.repeat(64)
    const { createHash } = await import('node:crypto')
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const params = {
      clientId: client.clientId,
      redirectUri: 'http://127.0.0.1:9999/cb',
      codeChallenge: challenge,
      resource: 'http://localhost/mcp',
      state: null,
      scope: 'mcp'
    }
    const code = await a.issueCode('bob', params)
    const exchange = {
      code,
      clientId: client.clientId,
      redirectUri: params.redirectUri,
      codeVerifier: verifier
    }
    const tokens = await b.exchangeCode(exchange)
    await a.sync()
    expect(a.authenticate(tokens.accessToken, 'http://localhost/mcp')).toMatchObject({ sub: 'bob' })
    await expect(a.exchangeCode(exchange)).rejects.toThrow(/already used/)
  })
})

// ---------------------------------------------------------------------------------------

describe('Migration from the data folder', () => {
  async function dataFolder(): Promise<string> {
    const dir = await tempDir()
    await writeFile(
      join(dir, 'access.json'),
      JSON.stringify({
        version: 4,
        users: [{ sub: 'bob', name: 'Bob', lastSignInAt: null, lastSignInGroups: [] }],
        groups: [],
        assignments: []
      })
    )
    await writeFile(join(dir, 'connections.json'), JSON.stringify({ version: 1, connections: [] }))
    await writeFile(join(dir, 'mcp.json'), '{ not json')
    const userDir = join(dir, 'users', userDirName('bob'))
    await mkdir(userDir, { recursive: true })
    await writeFile(join(userDir, 'settings.json'), JSON.stringify({ query: { pageSize: 20 } }))
    await mkdir(join(dir, 'uploads'))
    await writeFile(
      join(dir, 'uploads', '0f8fad5b-d9cb-469f-a165-70867728950e'),
      Buffer.from([1, 2, 3])
    )
    return dir
  }

  it('copies the files once, even with replicas starting together', async () => {
    const dir = await dataFolder()
    const database = freshDatabase()
    const lines: string[] = []
    const [s1, s2] = [await state(database), await state(database)]
    const results = await Promise.all([
      migrateFileState(s1, MongoDocumentBackend.create(s1), dir, (l) => lines.push(l)),
      migrateFileState(s2, MongoDocumentBackend.create(s2), dir, (l) => lines.push(l))
    ])
    expect(results.map((r) => r.outcome).sort()).toEqual(['alreadyDone', 'migrated'])
    const migrated = results.find((r) => r.outcome === 'migrated')
    expect(migrated).toMatchObject({ documents: 3, uploads: 1 })
    expect(lines.some((l) => l.includes('mcp.json is not valid JSON'))).toBe(true)
    expect(lines.filter((l) => l.includes('migrated 3 documents'))).toHaveLength(1)

    const docs = MongoDocumentBackend.create(s1)
    expect(await docs.read('access.json')).toMatchObject({ users: [{ sub: 'bob' }] })
    expect(await docs.scope(`users/${userDirName('bob')}`).read('settings.json')).toEqual({
      query: { pageSize: 20 }
    })
    expect(await new MongoUploadBlobs(s1).get('0f8fad5b-d9cb-469f-a165-70867728950e')).toEqual(
      Buffer.from([1, 2, 3])
    )
    expect(
      await s1.collection(STATE_COLLECTIONS.meta).findOne({ _id: MIGRATION_ID as never })
    ).toMatchObject({
      outcome: 'migrated'
    })
    // A later start does nothing.
    const again = await migrateFileState(s1, docs, dir, (l) => lines.push(l))
    expect(again.outcome).toBe('alreadyDone')
  })

  it('leaves a database that already has data alone', async () => {
    const dir = await dataFolder()
    const opened = await state()
    const docs = MongoDocumentBackend.create(opened)
    await docs.write('access.json', { version: 4, users: [], groups: [], assignments: [] })
    const result = await migrateFileState(opened, docs, dir, () => undefined)
    expect(result.outcome).toBe('skipped')
    expect(await docs.read('connections.json', null)).toBeNull()
  })
})
