import { randomUUID } from 'node:crypto'
import {
  MAX_SAVED_QUERIES,
  MAX_SAVED_QUERY_NAME_LENGTH,
  SAVED_QUERY_SCOPES,
  type DefaultQuery,
  type Library,
  type SaveQueryRequest,
  type SavedQuery,
  type SavedQueryScope,
  type SetDefaultQueryRequest
} from '@shared/types/library'
import { JsonStore } from '../../storage/json-store'
import { isValidTimestamp, sanitizeQueryText } from '../history/history-validation'
import { isPlainObject } from '../settings/settings-validation'

export const LIBRARY_FILE = 'saved-queries.json'
const FILE_VERSION = 1
const MAX_NAME_LENGTH = 1024

export type LibraryListener = (library: Library) => void

export interface LibraryServiceOptions {
  now?: () => Date
  newId?: () => string
}

function isName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_NAME_LENGTH
}

function sanitizeSavedQuery(raw: unknown): SavedQuery | null {
  if (!isPlainObject(raw)) return null
  const { id, name, scope, database, collection, createdAt, updatedAt } = raw
  if (typeof id !== 'string' || id === '' || id.length > 128) return null
  if (typeof name !== 'string' || name.trim() === '' || name.length > MAX_SAVED_QUERY_NAME_LENGTH)
    return null
  if (!(SAVED_QUERY_SCOPES as readonly unknown[]).includes(scope)) return null
  if (raw['type'] !== 'find') return null
  const query = sanitizeQueryText(raw['query'])
  if (query === null || !isValidTimestamp(createdAt) || !isValidTimestamp(updatedAt)) return null
  if (scope === 'collection' && !(isName(database) && isName(collection))) return null
  return {
    id,
    name,
    scope: scope as SavedQueryScope,
    database: scope === 'collection' ? (database as string) : null,
    collection: scope === 'collection' ? (collection as string) : null,
    type: 'find',
    query,
    createdAt,
    updatedAt
  }
}

function sanitizeDefault(raw: unknown): DefaultQuery | null {
  if (!isPlainObject(raw)) return null
  const { database, collection, updatedAt } = raw
  const query = sanitizeQueryText(raw['query'])
  if (!isName(database) || !isName(collection) || query === null) return null
  if (!isValidTimestamp(updatedAt)) return null
  return { database, collection, query, updatedAt }
}

const sameCollection = (
  a: { database: string | null; collection: string | null },
  b: { database: string | null; collection: string | null }
): boolean => a.database === b.database && a.collection === b.collection

/**
 * Saved queries and per-collection default queries (features/saved-queries.md), persisted in
 * `<dir>/saved-queries.json` and shared by every window (server mode: one per user).
 */
export class LibraryService {
  private readonly store: JsonStore
  private queries: SavedQuery[] = []
  private defaults: DefaultQuery[] = []
  private readonly listeners = new Set<LibraryListener>()
  private writing: Promise<void> | null = null
  private dirty = false
  private readonly now: () => Date
  private readonly newId: () => string

  constructor(dir: string, options: LibraryServiceOptions = {}) {
    this.store = new JsonStore(dir)
    this.now = options.now ?? (() => new Date())
    this.newId = options.newId ?? randomUUID
  }

  async load(): Promise<void> {
    const raw = await this.store.read(LIBRARY_FILE, null)
    const queries = isPlainObject(raw) && Array.isArray(raw['queries']) ? raw['queries'] : []
    const defaults = isPlainObject(raw) && Array.isArray(raw['defaults']) ? raw['defaults'] : []
    const ids = new Set<string>()
    this.queries = []
    for (const item of queries as unknown[]) {
      const query = sanitizeSavedQuery(item)
      if (query === null || ids.has(query.id)) continue
      ids.add(query.id)
      this.queries.push(query)
    }
    this.defaults = []
    for (const item of defaults as unknown[]) {
      const value = sanitizeDefault(item)
      if (value && !this.defaults.some((d) => sameCollection(d, value))) this.defaults.push(value)
    }
  }

  get(): Library {
    return structuredClone({ queries: this.queries, defaults: this.defaults })
  }

  /** Creates, updates (by id) or replaces (same name and scope) a saved query. */
  save(request: SaveQueryRequest): SavedQuery | null {
    const at = this.now().toISOString()
    const name = request.name.trim()
    const database = request.scope === 'collection' ? request.database : null
    const collection = request.scope === 'collection' ? request.collection : null
    const existing =
      request.id !== undefined
        ? this.queries.find((q) => q.id === request.id)
        : this.queries.find(
            (q) =>
              q.scope === request.scope &&
              q.name === name &&
              sameCollection(q, { database, collection })
          )
    if (request.id !== undefined && !existing) return null
    const saved: SavedQuery = {
      id: existing?.id ?? this.newId(),
      name,
      scope: request.scope,
      database,
      collection,
      type: 'find',
      query: { ...request.query },
      createdAt: existing?.createdAt ?? at,
      updatedAt: at
    }
    if (existing) {
      this.queries = this.queries.map((q) => (q.id === saved.id ? saved : q))
    } else {
      if (this.queries.length >= MAX_SAVED_QUERIES) return null
      this.queries = [...this.queries, saved]
    }
    this.changed()
    return structuredClone(saved)
  }

  /** Returns false for an unknown id. */
  delete(id: string): boolean {
    const kept = this.queries.filter((q) => q.id !== id)
    if (kept.length === this.queries.length) return false
    this.queries = kept
    this.changed()
    return true
  }

  setDefault(request: SetDefaultQueryRequest): void {
    const others = this.defaults.filter((d) => !sameCollection(d, request))
    this.defaults =
      request.query === null
        ? others
        : [
            ...others,
            {
              database: request.database,
              collection: request.collection,
              query: { ...request.query },
              updatedAt: this.now().toISOString()
            }
          ]
    this.changed()
  }

  onChange(listener: LibraryListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async flush(): Promise<void> {
    while (this.writing) await this.writing
  }

  private changed(): void {
    this.dirty = true
    if (!this.writing) this.writing = this.drain()
    const library = this.get()
    for (const listener of [...this.listeners]) {
      try {
        listener(library)
      } catch (error) {
        console.error('[library] change listener failed', error)
      }
    }
  }

  private async drain(): Promise<void> {
    try {
      while (this.dirty) {
        this.dirty = false
        await this.store.write(LIBRARY_FILE, {
          version: FILE_VERSION,
          queries: this.queries,
          defaults: this.defaults
        })
      }
    } catch (error) {
      console.error('[library] write failed', error)
    } finally {
      this.writing = null
    }
  }
}
