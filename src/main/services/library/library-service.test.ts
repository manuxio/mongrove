import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Library } from '@shared/types/library'
import { LIBRARY_FILE, LibraryService } from './library-service'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-library-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const query = { filter: '{ status: "failed" }', projection: '', sort: '', skip: 0, limit: 20 }

function createService(): LibraryService {
  let id = 0
  return new LibraryService(dir, {
    newId: () => `q${++id}`,
    now: () => new Date('2026-12-16T10:00:00.000Z')
  })
}

describe('LibraryService', () => {
  it('saves collection and global queries and reloads them', async () => {
    const service = createService()
    await service.load()
    const own = service.save({
      name: ' Failed ',
      scope: 'collection',
      database: 'shop',
      collection: 'orders',
      query
    })
    const global = service.save({
      name: 'Recent',
      scope: 'global',
      // Ignored for global queries.
      database: 'shop',
      collection: 'orders',
      query
    })
    expect(own).toMatchObject({ id: 'q1', name: 'Failed', database: 'shop', type: 'find' })
    expect(global).toMatchObject({ id: 'q2', database: null, collection: null })
    await service.flush()

    const reloaded = new LibraryService(dir)
    await reloaded.load()
    expect(reloaded.get().queries).toEqual([own, global])
  })

  it('replaces a query with the same name and scope, or updates by id', async () => {
    const service = createService()
    await service.load()
    const ref = { scope: 'collection' as const, database: 'shop', collection: 'orders' }
    const first = service.save({ ...ref, name: 'A', query })
    const replaced = service.save({ ...ref, name: 'A', query: { ...query, limit: 5 } })
    expect(replaced?.id).toBe(first?.id)
    expect(service.get().queries).toHaveLength(1)
    // Same name on another collection is another query.
    service.save({ ...ref, collection: 'users', name: 'A', query })
    expect(service.get().queries).toHaveLength(2)
    const renamed = service.save({ ...ref, id: first?.id, name: 'B', query })
    expect(renamed).toMatchObject({ id: first?.id, name: 'B' })
    expect(service.save({ ...ref, id: 'missing', name: 'C', query })).toBeNull()
  })

  it('deletes queries and sets / removes default queries, notifying listeners', async () => {
    const service = createService()
    await service.load()
    const seen: Library[] = []
    service.onChange((library) => seen.push(library))
    const saved = service.save({
      name: 'A',
      scope: 'global',
      database: null,
      collection: null,
      query
    })
    expect(service.delete(saved?.id ?? '')).toBe(true)
    expect(service.delete('missing')).toBe(false)
    service.setDefault({ database: 'shop', collection: 'orders', query })
    service.setDefault({ database: 'shop', collection: 'orders', query: { ...query, limit: 1 } })
    expect(service.get().defaults).toEqual([
      {
        database: 'shop',
        collection: 'orders',
        query: { ...query, limit: 1 },
        updatedAt: '2026-12-16T10:00:00.000Z'
      }
    ])
    service.setDefault({ database: 'shop', collection: 'orders', query: null })
    expect(service.get().defaults).toEqual([])
    expect(seen).toHaveLength(5)
  })

  it('drops invalid stored queries and defaults', async () => {
    await writeFile(
      join(dir, LIBRARY_FILE),
      JSON.stringify({
        version: 1,
        queries: [
          { id: 'x', name: 'No type', scope: 'global', query },
          {
            id: 'y',
            name: 'Collection without names',
            scope: 'collection',
            type: 'find',
            query,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
          }
        ],
        defaults: [{ database: 'shop', collection: 'orders', query: {}, updatedAt: 'x' }]
      })
    )
    const service = new LibraryService(dir)
    await service.load()
    expect(service.get()).toEqual({ queries: [], defaults: [], pipelines: [], scripts: [] })
  })
})

describe('LibraryService pipelines', () => {
  const stages = [
    { operator: '$match', body: '{ status: "A" }', enabled: true, name: 'Only A' },
    { operator: '$limit', body: '20', enabled: false, name: '' }
  ]

  it('saves, replaces by name, reloads and deletes pipelines', async () => {
    const service = createService()
    await service.load()
    const ref = { scope: 'collection' as const, database: 'shop', collection: 'orders' }
    const saved = service.savePipeline({ ...ref, name: ' Top ', stages })
    expect(saved).toMatchObject({ id: 'q1', name: 'Top', database: 'shop', stages })
    const replaced = service.savePipeline({ ...ref, name: 'Top', stages: stages.slice(0, 1) })
    expect(replaced?.id).toBe('q1')
    expect(service.get().pipelines).toHaveLength(1)
    expect(service.savePipeline({ ...ref, id: 'missing', name: 'X', stages })).toBeNull()
    await service.flush()

    const reloaded = new LibraryService(dir)
    await reloaded.load()
    expect(reloaded.get().pipelines).toEqual([replaced])
    expect(reloaded.delete('q1')).toBe(true)
    expect(reloaded.get().pipelines).toEqual([])
  })

  const options = {
    allowDiskUse: false,
    collation: '{ locale: "it" }',
    hint: 'status_1',
    let: '{ min: 5 }',
    bypassDocumentValidation: true
  }

  it('keeps the description and options, and updates only the description by id', async () => {
    const service = createService()
    await service.load()
    const ref = { scope: 'global' as const, database: null, collection: null }
    const saved = service.savePipeline({
      ...ref,
      name: 'Top',
      description: 'Top customers\nby revenue',
      stages,
      options
    })
    expect(saved).toMatchObject({ description: 'Top customers\nby revenue', options })
    // Replacing by name without a description keeps the existing one.
    const replaced = service.savePipeline({ ...ref, name: 'Top', stages })
    expect(replaced?.description).toBe('Top customers\nby revenue')
    expect(replaced?.options).toBeUndefined()
    // The Load dialog resends the pipeline unchanged with the new description.
    const edited = service.savePipeline({
      ...ref,
      id: saved?.id,
      name: 'Top',
      description: '',
      stages,
      options
    })
    expect(edited).toMatchObject({ id: 'q1', description: '', stages, options })
    await service.flush()

    const reloaded = new LibraryService(dir)
    await reloaded.load()
    expect(reloaded.get().pipelines).toEqual([edited])
  })

  it('loads pipelines saved without description and options', async () => {
    const stored = {
      id: 'p',
      name: 'Old',
      scope: 'global',
      stages,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
    await writeFile(
      join(dir, LIBRARY_FILE),
      JSON.stringify({
        version: 1,
        queries: [],
        defaults: [],
        pipelines: [
          stored,
          // Damaged fields fall back to none rather than dropping the pipeline.
          { ...stored, id: 'p2', description: 3, options: { allowDiskUse: 'yes' } }
        ]
      })
    )
    const service = new LibraryService(dir)
    await service.load()
    const expected = { ...stored, database: null, collection: null, description: '' }
    expect(service.get().pipelines).toEqual([expected, { ...expected, id: 'p2' }])
  })

  it('drops stored pipelines with invalid stages', async () => {
    await writeFile(
      join(dir, LIBRARY_FILE),
      JSON.stringify({
        version: 1,
        queries: [],
        defaults: [],
        pipelines: [
          {
            id: 'p',
            name: 'Bad',
            scope: 'global',
            stages: [{ operator: 'match', body: '{}', enabled: true, name: '' }],
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
          }
        ]
      })
    )
    const service = new LibraryService(dir)
    await service.load()
    expect(service.get().pipelines).toEqual([])
  })
})

describe('LibraryService scripts', () => {
  const code = 'const n = db.orders.countDocuments({})\nprint(n)'

  it('saves, replaces by name and connection, reloads and deletes scripts', async () => {
    const service = createService()
    await service.load()
    const saved = service.saveScript({
      name: ' Count ',
      scope: 'connection',
      connectionId: 'c1',
      description: 'Counts orders',
      code
    })
    expect(saved).toEqual({
      id: 'q1',
      name: 'Count',
      scope: 'connection',
      connectionId: 'c1',
      description: 'Counts orders',
      code,
      createdAt: '2026-12-16T10:00:00.000Z',
      updatedAt: '2026-12-16T10:00:00.000Z'
    })
    // Same name on another connection, and globally: separate scripts.
    const other = service.saveScript({
      name: 'Count',
      scope: 'connection',
      connectionId: 'c2',
      code
    })
    const global = service.saveScript({ name: 'Count', scope: 'global', connectionId: 'c1', code })
    expect(other?.id).toBe('q2')
    expect(global).toMatchObject({ id: 'q3', connectionId: null, description: '' })
    // Same name and connection: replaced, keeping the description when none is sent.
    const replaced = service.saveScript({
      name: 'Count',
      scope: 'connection',
      connectionId: 'c1',
      code: 'print(1)'
    })
    expect(replaced).toMatchObject({ id: 'q1', code: 'print(1)', description: 'Counts orders' })
    expect(
      service.saveScript({ id: 'missing', name: 'X', scope: 'global', connectionId: null, code })
    ).toBeNull()
    expect(service.get().scripts).toHaveLength(3)
    await service.flush()

    const reloaded = new LibraryService(dir)
    await reloaded.load()
    expect(reloaded.get().scripts).toEqual(service.get().scripts)
    expect(reloaded.delete('q1')).toBe(true)
    expect(reloaded.get().scripts.map((s) => s.id)).toEqual(['q2', 'q3'])
  })

  it('updates a script by id (Save of a loaded script)', async () => {
    const service = createService()
    await service.load()
    service.saveScript({ name: 'A', scope: 'global', connectionId: null, code })
    const updated = service.saveScript({
      id: 'q1',
      name: 'A',
      scope: 'global',
      connectionId: null,
      code: 'print(2)'
    })
    expect(updated).toMatchObject({ id: 'q1', code: 'print(2)' })
    expect(service.get().scripts).toHaveLength(1)
  })

  it('loads older library files with no scripts and drops invalid ones', async () => {
    await writeFile(
      join(dir, LIBRARY_FILE),
      JSON.stringify({ version: 1, queries: [], defaults: [], pipelines: [] })
    )
    const older = new LibraryService(dir)
    await older.load()
    expect(older.get().scripts).toEqual([])

    const at = '2026-01-01T00:00:00Z'
    await writeFile(
      join(dir, LIBRARY_FILE),
      JSON.stringify({
        version: 1,
        scripts: [
          {
            id: 'a',
            name: 'No connection',
            scope: 'connection',
            code,
            createdAt: at,
            updatedAt: at
          },
          { id: 'b', name: 'No code', scope: 'global', createdAt: at, updatedAt: at },
          { id: 'c', name: 'Bad scope', scope: 'collection', code, createdAt: at, updatedAt: at },
          {
            id: 'd',
            name: 'Old',
            scope: 'global',
            connectionId: 'x',
            code,
            createdAt: at,
            updatedAt: at
          }
        ]
      })
    )
    const service = new LibraryService(dir)
    await service.load()
    expect(service.get().scripts).toEqual([
      {
        id: 'd',
        name: 'Old',
        scope: 'global',
        connectionId: null,
        description: '',
        code,
        createdAt: at,
        updatedAt: at
      }
    ])
  })
})
