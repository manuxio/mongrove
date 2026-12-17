/**
 * Contract of `DocumentBackend`: the data-folder and the MongoDB implementations pass the
 * same tests; the cross-replica behaviour is tested on MongoDB only.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { eventually } from '../test-support'
import {
  FileDocumentBackend,
  STATE_CONFLICT_CODE,
  StateConflictError,
  type DocumentBackend
} from './document-backend'
import { MongoDocumentBackend } from './mongo-documents'
import type { MongoState } from './mongo-state'
import { connectState, freshDatabase, startMongo } from './state-test-support'

let mongo: MongoMemoryServer
const cleanups: Array<() => Promise<void>> = []

beforeAll(async () => {
  mongo = await startMongo()
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

afterAll(async () => {
  await mongo.stop()
})

async function fileBackend(): Promise<DocumentBackend> {
  const dir = await mkdtemp(join(tmpdir(), 'mongrove-docs-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  return new FileDocumentBackend(dir)
}

async function mongoState(database: string): Promise<MongoState> {
  const state = await connectState(mongo.getUri(), database)
  cleanups.push(() => state.close())
  return state
}

async function mongoBackend(): Promise<DocumentBackend> {
  return MongoDocumentBackend.create(await mongoState(freshDatabase()))
}

describe.each([
  ['data folder', fileBackend],
  ['MongoDB', mongoBackend]
])('DocumentBackend contract (%s)', (_name, create) => {
  it('reads the fallback for a missing document, and what was written', async () => {
    const docs = await create()
    expect(await docs.read('a.json', { none: true })).toEqual({ none: true })
    expect(await docs.read('a.json')).toBeUndefined()
    const value = { $set: { 'dotted.key': 1 }, list: [1, 'two', null], nested: { deep: true } }
    await docs.write('a.json', value)
    expect(await docs.read('a.json')).toEqual(value)
    await docs.write('a.json', { version: 2 })
    expect(await docs.read('a.json')).toEqual({ version: 2 })
  })

  it('removes documents', async () => {
    const docs = await create()
    await docs.write('a.json', { x: 1 })
    await docs.remove('a.json')
    await docs.remove('missing.json')
    expect(await docs.read('a.json', null)).toBeNull()
    await docs.write('a.json', { x: 2 })
    expect(await docs.read('a.json')).toEqual({ x: 2 })
  })

  it('keeps scopes apart', async () => {
    const docs = await create()
    const one = docs.scope('users/aaaa')
    const two = docs.scope('users/bbbb')
    await one.write('settings.json', { who: 'one' })
    await two.write('settings.json', { who: 'two' })
    await docs.write('settings.json', { who: 'root' })
    expect(await one.read('settings.json')).toEqual({ who: 'one' })
    expect(await two.read('settings.json')).toEqual({ who: 'two' })
    expect(await docs.read('settings.json')).toEqual({ who: 'root' })
  })

  it('is not stale after its own writes, and runs exclusive sections (reentrant)', async () => {
    const docs = await create()
    await docs.write('a.json', { x: 1 })
    expect(await docs.isStale('a.json')).toBe(false)
    expect(
      await docs.exclusive('a.json', () => docs.exclusive('a.json', () => Promise.resolve(42)))
    ).toBe(42)
  })
})

describe('MongoDocumentBackend across replicas', () => {
  async function twoReplicas(): Promise<[DocumentBackend, DocumentBackend]> {
    const database = freshDatabase()
    const a = MongoDocumentBackend.create(await mongoState(database))
    const b = MongoDocumentBackend.create(await mongoState(database))
    return [a, b]
  }

  it('sees the other replica’s writes as stale, and is told about them', async () => {
    const [a, b] = await twoReplicas()
    const seen: string[] = []
    b.onRemoteChange((id) => seen.push(id))
    await a.write('access.json', { v: 1 })
    expect(await b.read('access.json')).toEqual({ v: 1 })
    expect(await b.isStale('access.json')).toBe(false)
    await a.scope('users/abc').write('settings.json', { v: 2 })
    await a.write('access.json', { v: 3 })
    expect(await b.isStale('access.json')).toBe(true)
    await eventually(() => expect(seen).toContain('access.json'))
    await eventually(() => expect(seen).toContain('users/abc/settings.json'))
  })

  it('refuses a write over a version it has not seen (and tells its listeners)', async () => {
    const [a, b] = await twoReplicas()
    await a.write('connections.json', { v: 1 })
    await b.read('connections.json')
    await a.write('connections.json', { v: 2 })
    const seen: string[] = []
    b.onRemoteChange((id) => seen.push(id))
    const error = await b.write('connections.json', { v: 'lost' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(StateConflictError)
    expect((error as StateConflictError).code).toBe(STATE_CONFLICT_CODE)
    expect(await a.read('connections.json')).toEqual({ v: 2 })
    await eventually(() => expect(seen).toContain('connections.json'))
    // After reading the latest version, the write goes through.
    await b.read('connections.json')
    await b.write('connections.json', { v: 3 })
    expect(await a.read('connections.json')).toEqual({ v: 3 })
  })

  it('refuses to create a document another replica created meanwhile', async () => {
    const [a, b] = await twoReplicas()
    expect(await b.read('new.json', null)).toBeNull()
    await a.write('new.json', { by: 'a' })
    await expect(b.write('new.json', { by: 'b' })).rejects.toBeInstanceOf(StateConflictError)
  })

  it('lets the last writer win for the documents of a scope that say so', async () => {
    const [a, b] = await twoReplicas()
    const scopeA = a.scope('users/abc', { lastWriterWins: ['session.json'] })
    const scopeB = b.scope('users/abc', { lastWriterWins: ['session.json'] })
    await scopeA.write('session.json', { by: 'a' })
    await scopeB.read('session.json')
    await scopeA.write('session.json', { by: 'a2' })
    await scopeB.write('session.json', { by: 'b' })
    expect(await scopeA.read('session.json')).toEqual({ by: 'b' })
  })

  it('runs exclusive sections one at a time in one process', async () => {
    const [a] = await twoReplicas()
    const order: string[] = []
    const section = (label: string) =>
      a.exclusive('a.json', async () => {
        order.push(`${label}:in`)
        await new Promise((resolve) => setTimeout(resolve, 20))
        order.push(`${label}:out`)
        return label
      })
    expect(await Promise.all([section('a'), section('b')])).toEqual(['a', 'b'])
    expect(order).toEqual(['a:in', 'a:out', 'b:in', 'b:out'])
  })

  it('serialises exclusive sections across replicas', async () => {
    const [a, b] = await twoReplicas()
    let inside = 0
    let overlap = false
    const section = (docs: DocumentBackend) =>
      docs.exclusive('access.json', async () => {
        inside++
        if (inside > 1) overlap = true
        await new Promise((resolve) => setTimeout(resolve, 30))
        inside--
      })
    await Promise.all([section(a), section(b), section(a), section(b)])
    expect(overlap).toBe(false)
  })
})

describe('MongoDocumentBackend on a replica set', () => {
  it('uses a change stream to hear about other replicas’ writes', async () => {
    const { MongoMemoryReplSet } = await import('mongodb-memory-server')
    const set = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    cleanups.push(async () => {
      await set.stop()
    })
    const database = freshDatabase()
    const stateA = await connectState(set.getUri(), database)
    const stateB = await connectState(set.getUri(), database)
    cleanups.push(() => stateA.close())
    cleanups.push(() => stateB.close())
    expect(stateB.feedMode).toBe('changeStream')
    const a = MongoDocumentBackend.create(stateA)
    const b = MongoDocumentBackend.create(stateB)
    const seen: string[] = []
    b.onRemoteChange((id) => seen.push(id))
    // The stream may need a moment to open: write until it is heard.
    const started = Date.now()
    while (!seen.includes('mcp.json') && Date.now() - started < 15_000) {
      await a.write('mcp.json', { enabled: true, at: Date.now() })
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    expect(seen).toContain('mcp.json')
  }, 60_000)
})
