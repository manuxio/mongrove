import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HistoryChange, NewHistoryEntry } from '@shared/types/history'
import { HISTORY_FILE, HistoryService } from './history-service'
import { sanitizeHistoryEntry, sanitizeNewHistoryEntry } from './history-validation'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-history-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const query = { filter: '{ a: 1 }', projection: '', sort: '{ _id: -1 }', skip: 0, limit: 0 }

function newEntry(patch: Partial<NewHistoryEntry> = {}): NewHistoryEntry {
  return {
    type: 'find',
    connectionId: 'c1',
    connectionName: 'Local',
    environment: 'none',
    database: 'shop',
    collection: 'orders',
    query,
    text: null,
    durationMs: 12,
    resultCount: 3,
    hasMore: false,
    outcome: 'success',
    error: null,
    ...patch
  }
}

/** A service with predictable ids and times (one second apart). */
function createService(limit = 1000): HistoryService {
  let id = 0
  let clock = Date.parse('2026-12-16T10:00:00.000Z')
  return new HistoryService(dir, {
    limit: () => limit,
    newId: () => `h${++id}`,
    now: () => new Date((clock += 1000))
  })
}

async function readFileEntries(): Promise<unknown[]> {
  const raw = JSON.parse(await readFile(join(dir, HISTORY_FILE), 'utf8')) as { entries: unknown[] }
  return raw.entries
}

describe('history validation', () => {
  it('accepts a complete new entry and drops error details of successful runs', () => {
    expect(sanitizeNewHistoryEntry({ ...newEntry(), error: { code: 'x', message: 'y' } })).toEqual(
      newEntry()
    )
  })

  it('rejects unknown types, outcomes, environments and entries without query or text', () => {
    expect(sanitizeNewHistoryEntry({ ...newEntry(), type: 'drop' })).toBeNull()
    expect(sanitizeNewHistoryEntry({ ...newEntry(), outcome: 'maybe' })).toBeNull()
    expect(sanitizeNewHistoryEntry({ ...newEntry(), environment: 'staging' })).toBeNull()
    expect(sanitizeNewHistoryEntry({ ...newEntry(), query: null })).toBeNull()
    expect(sanitizeNewHistoryEntry({ ...newEntry(), query: { filter: 1 } })).toBeNull()
    expect(sanitizeNewHistoryEntry({ ...newEntry(), durationMs: -1 })).toBeNull()
    expect(sanitizeNewHistoryEntry({ ...newEntry(), connectionId: '' })).toBeNull()
    expect(sanitizeNewHistoryEntry('x')).toBeNull()
  })

  it('accepts the reserved types with a text', () => {
    expect(
      sanitizeNewHistoryEntry({ ...newEntry(), type: 'aggregate', query: null, text: '[]' })
    ).toMatchObject({ type: 'aggregate', text: '[]', query: null })
  })

  it('keeps the error of a failed run (message capped)', () => {
    const entry = sanitizeNewHistoryEntry({
      ...newEntry(),
      outcome: 'error',
      error: { code: 'errors:query.server', message: 'x'.repeat(10_000) }
    })
    expect(entry?.error?.code).toBe('errors:query.server')
    expect(entry?.error?.message.length).toBe(4000)
  })

  it('validates stored entries (id, time, note, star)', () => {
    const stored = {
      ...newEntry(),
      id: 'a',
      at: '2026-12-16T10:00:00Z',
      note: '',
      savedQueryId: 's'
    }
    expect(sanitizeHistoryEntry(stored)).toMatchObject({
      id: 'a',
      at: '2026-12-16T10:00:00.000Z',
      note: null,
      savedQueryId: 's'
    })
    expect(sanitizeHistoryEntry({ ...stored, at: 'yesterday' })).toBeNull()
    expect(sanitizeHistoryEntry({ ...stored, id: '' })).toBeNull()
  })
})

describe('HistoryService', () => {
  it('adds entries newest first, persists them and reloads them', async () => {
    const service = createService()
    await service.load()
    const first = service.add(newEntry())
    const second = service.add(newEntry({ type: 'count', resultCount: 7 }))
    expect(first).toMatchObject({ id: 'h1', note: null, savedQueryId: null })
    expect(service.list().map((e) => e.id)).toEqual(['h2', 'h1'])
    await service.flush()
    expect(await readFileEntries()).toHaveLength(2)

    const reloaded = new HistoryService(dir)
    await reloaded.load()
    expect(reloaded.list()).toEqual([second, first])
  })

  it('never stores connection details beyond id, name and environment', async () => {
    const service = createService()
    await service.load()
    service.add(newEntry())
    await service.flush()
    const text = await readFile(join(dir, HISTORY_FILE), 'utf8')
    expect(text).not.toMatch(/mongodb:\/\/|password|host/i)
  })

  it('keeps at most `limit` entries and trims when the limit is lowered', async () => {
    let limit = 3
    const service = new HistoryService(dir, { limit: () => limit })
    await service.load()
    for (let i = 0; i < 5; i++) service.add(newEntry({ resultCount: i }))
    expect(service.list().map((e) => e.resultCount)).toEqual([4, 3, 2])
    const changes: HistoryChange[] = []
    service.onChange((change) => changes.push(change))
    limit = 1
    service.applyLimit()
    expect(service.list().map((e) => e.resultCount)).toEqual([4])
    expect(changes).toEqual([{ kind: 'reset' }])
  })

  it('updates notes and stars, removes entries and clears, with change events', async () => {
    const service = createService()
    await service.load()
    const changes: HistoryChange[] = []
    service.onChange((change) => changes.push(change))
    const a = service.add(newEntry())
    const b = service.add(newEntry())
    expect(service.update({ id: a.id, note: 'slow on prod', savedQueryId: 's1' })).toMatchObject({
      note: 'slow on prod',
      savedQueryId: 's1'
    })
    expect(service.update({ id: a.id, note: '  ' })?.note).toBeNull()
    expect(service.update({ id: 'missing', note: 'x' })).toBeNull()
    service.unlinkSavedQuery('s1')
    expect(service.get(a.id)?.savedQueryId).toBeNull()
    service.remove([b.id, 'missing'])
    expect(service.list().map((e) => e.id)).toEqual([a.id])
    service.clear()
    expect(service.list()).toEqual([])
    expect(changes.map((c) => c.kind)).toEqual([
      'added',
      'added',
      'updated',
      'updated',
      'reset',
      'removed',
      'reset'
    ])
    await service.flush()
    expect(await readFileEntries()).toEqual([])
  })

  it('imports valid entries once, sorted by time, and counts the skipped ones', async () => {
    const service = createService()
    await service.load()
    const existing = service.add(newEntry())
    const imported = [
      { ...newEntry(), id: 'old', at: '2020-01-01T00:00:00.000Z', note: null, savedQueryId: null },
      { ...newEntry(), id: existing.id, at: existing.at, note: null, savedQueryId: null },
      { nonsense: true },
      { ...newEntry(), id: 'old', at: '2020-01-01T00:00:00.000Z', note: null, savedQueryId: null }
    ]
    expect(service.import(imported)).toEqual({ imported: 1, skipped: 3 })
    expect(service.list().map((e) => e.id)).toEqual([existing.id, 'old'])
  })

  it('survives a missing or corrupted file and drops invalid stored entries', async () => {
    const empty = new HistoryService(dir)
    await empty.load()
    expect(empty.list()).toEqual([])

    await writeFile(join(dir, HISTORY_FILE), '{ not json')
    const corrupted = new HistoryService(dir)
    await corrupted.load()
    expect(corrupted.list()).toEqual([])

    const valid = { ...newEntry(), id: 'ok', at: '2026-12-16T10:00:00.000Z' }
    await writeFile(
      join(dir, HISTORY_FILE),
      JSON.stringify({ version: 1, entries: [valid, { id: 'bad' }, valid] })
    )
    const partial = new HistoryService(dir)
    await partial.load()
    expect(partial.list().map((e) => e.id)).toEqual(['ok'])
  })

  it('coalesces bursts of changes into few writes, ending with the latest state', async () => {
    const service = createService()
    await service.load()
    for (let i = 0; i < 50; i++) service.add(newEntry({ resultCount: i }))
    await service.flush()
    const entries = (await readFileEntries()) as { resultCount: number }[]
    expect(entries).toHaveLength(50)
    expect(entries[0]?.resultCount).toBe(49)
  })
})
