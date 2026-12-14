import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JsonStore } from './json-store'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-store-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('JsonStore', () => {
  it('returns the fallback when the file does not exist', async () => {
    const store = new JsonStore(dir)
    expect(await store.read('missing.json', { a: 1 })).toEqual({ a: 1 })
    expect(await store.read('missing.json')).toBeUndefined()
  })

  it('writes and reads back JSON', async () => {
    const store = new JsonStore(dir)
    await store.write('data.json', { a: 1, list: ['x', null, true] })
    expect(await store.read('data.json')).toEqual({ a: 1, list: ['x', null, true] })
    const text = await readFile(join(dir, 'data.json'), 'utf8')
    expect(JSON.parse(text)).toEqual({ a: 1, list: ['x', null, true] })
  })

  it('creates the directory if needed', async () => {
    const nested = join(dir, 'a', 'b')
    const store = new JsonStore(nested)
    await store.write('x.json', [1])
    expect(await store.read('x.json')).toEqual([1])
  })

  it('returns the fallback for a corrupted file', async () => {
    await writeFile(join(dir, 'bad.json'), '{ not json', 'utf8')
    const store = new JsonStore(dir)
    expect(await store.read('bad.json', 'fallback')).toBe('fallback')
  })

  it('leaves no temp files behind', async () => {
    const store = new JsonStore(dir)
    await store.write('a.json', { v: 1 })
    await store.write('a.json', { v: 2 })
    expect(await readdir(dir)).toEqual(['a.json'])
  })

  it('serialises concurrent writes; the last one wins', async () => {
    const store = new JsonStore(dir)
    await Promise.all(Array.from({ length: 20 }, (_, i) => store.write('c.json', { i })))
    expect(await store.read('c.json')).toEqual({ i: 19 })
    expect(await readdir(dir)).toEqual(['c.json'])
  })

  it('a read issued after a write sees the written value', async () => {
    const store = new JsonStore(dir)
    void store.write('r.json', { v: 'new' })
    expect(await store.read('r.json')).toEqual({ v: 'new' })
  })

  it('rejects values that are not JSON-serialisable and keeps the old file', async () => {
    const store = new JsonStore(dir)
    await store.write('k.json', { ok: true })
    await expect(store.write('k.json', undefined)).rejects.toThrow()
    expect(await store.read('k.json')).toEqual({ ok: true })
    expect(await readdir(dir)).toEqual(['k.json'])
  })

  it('rejects file names that could escape the directory', async () => {
    const store = new JsonStore(dir)
    for (const name of ['../x.json', 'a/b.json', 'a\\b.json', '.hidden.json', 'x.txt', '']) {
      await expect(store.read(name)).rejects.toThrow(/Invalid store file name/)
      await expect(store.write(name, 1)).rejects.toThrow(/Invalid store file name/)
    }
  })

  it('removes files, ignoring missing ones', async () => {
    const store = new JsonStore(dir)
    await store.write('d.json', 1)
    await store.remove('d.json')
    await store.remove('d.json')
    expect(await readdir(dir)).toEqual([])
  })
})
