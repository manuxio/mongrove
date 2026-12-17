import { randomUUID } from 'node:crypto'
import {
  DEFAULT_HISTORY_LIMIT,
  MAX_HISTORY_LIMIT,
  type HistoryChange,
  type HistoryEntry,
  type ImportHistoryResponse,
  type NewHistoryEntry,
  type UpdateHistoryEntryRequest
} from '@shared/types/history'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'
import { isPlainObject } from '../settings/settings-validation'
import { sanitizeHistoryEntry } from './history-validation'

export const HISTORY_FILE = 'history.json'
const FILE_VERSION = 1

export type HistoryListener = (change: HistoryChange) => void

export interface HistoryServiceOptions {
  /** Entries kept (Settings › Queries › History limit). */
  limit?: () => number
  now?: () => Date
  newId?: () => string
}

function byNewest(a: HistoryEntry, b: HistoryEntry): number {
  return a.at < b.at ? 1 : a.at > b.at ? -1 : 0
}

/**
 * The query history (features/query-history.md), persisted in `<dir>/history.json` and
 * shared by every window (server mode: one per user). Newest entries first, at most
 * `limit()` of them. Writes are coalesced: one write in flight, the latest state written
 * after it. Never stores connection strings or secrets: entries carry the query text only.
 */
export class HistoryService {
  private readonly store: DocumentStore
  private entries: HistoryEntry[] = []
  private readonly listeners = new Set<HistoryListener>()
  private writing: Promise<void> | null = null
  private dirty = false
  private readonly limitOf: () => number
  private readonly now: () => Date
  private readonly newId: () => string

  constructor(dir: DocumentLocation, options: HistoryServiceOptions = {}) {
    this.store = documentStoreOf(dir)
    this.limitOf = options.limit ?? (() => DEFAULT_HISTORY_LIMIT)
    this.now = options.now ?? (() => new Date())
    this.newId = options.newId ?? randomUUID
  }

  private get limit(): number {
    const value = this.limitOf()
    return Number.isSafeInteger(value) && value > 0
      ? Math.min(value, MAX_HISTORY_LIMIT)
      : DEFAULT_HISTORY_LIMIT
  }

  /** Reads the file (missing or corrupted → empty; invalid entries are dropped). */
  async load(): Promise<void> {
    const raw = await this.store.read(HISTORY_FILE, null)
    const list = isPlainObject(raw) && Array.isArray(raw['entries']) ? raw['entries'] : []
    const seen = new Set<string>()
    const entries: HistoryEntry[] = []
    for (const item of list as unknown[]) {
      const entry = sanitizeHistoryEntry(item)
      if (entry === null || seen.has(entry.id)) continue
      seen.add(entry.id)
      entries.push(entry)
    }
    this.entries = entries.sort(byNewest).slice(0, this.limit)
  }

  /** Every entry, newest first. */
  list(): HistoryEntry[] {
    return this.entries.map((entry) => ({ ...entry }))
  }

  get(id: string): HistoryEntry | null {
    const entry = this.entries.find((e) => e.id === id)
    return entry ? { ...entry } : null
  }

  add(input: NewHistoryEntry): HistoryEntry {
    const entry: HistoryEntry = {
      id: this.newId(),
      at: this.now().toISOString(),
      ...input,
      note: null,
      savedQueryId: null
    }
    this.entries = [entry, ...this.entries].slice(0, this.limit)
    this.persist()
    this.emit({ kind: 'added', entry: { ...entry } })
    return { ...entry }
  }

  /** Sets or clears the note and the saved-query link. Returns null for an unknown id. */
  update(request: UpdateHistoryEntryRequest): HistoryEntry | null {
    const index = this.entries.findIndex((e) => e.id === request.id)
    const current = this.entries[index]
    if (!current) return null
    const next: HistoryEntry = { ...current }
    if (request.note !== undefined) {
      next.note = request.note === null || request.note.trim() === '' ? null : request.note
    }
    if (request.savedQueryId !== undefined) next.savedQueryId = request.savedQueryId
    this.entries = this.entries.map((e, i) => (i === index ? next : e))
    this.persist()
    this.emit({ kind: 'updated', entry: { ...next } })
    return { ...next }
  }

  remove(ids: readonly string[]): void {
    const drop = new Set(ids)
    const kept = this.entries.filter((e) => !drop.has(e.id))
    if (kept.length === this.entries.length) return
    const removed = this.entries.filter((e) => drop.has(e.id)).map((e) => e.id)
    this.entries = kept
    this.persist()
    this.emit({ kind: 'removed', ids: removed })
  }

  clear(): void {
    if (this.entries.length === 0) return
    this.entries = []
    this.persist()
    this.emit({ kind: 'reset' })
  }

  /** Removes the links to a deleted saved query (the star goes off). */
  unlinkSavedQuery(savedQueryId: string): void {
    let changed = false
    this.entries = this.entries.map((e) => {
      if (e.savedQueryId !== savedQueryId) return e
      changed = true
      return { ...e, savedQueryId: null }
    })
    if (!changed) return
    this.persist()
    this.emit({ kind: 'reset' })
  }

  /**
   * Merges exported entries: invalid ones and ids already present are skipped; the result is
   * sorted by time and cut to the limit.
   */
  import(raws: readonly unknown[]): ImportHistoryResponse {
    const known = new Set(this.entries.map((e) => e.id))
    const added: HistoryEntry[] = []
    for (const raw of raws) {
      const entry = sanitizeHistoryEntry(raw)
      if (entry === null || known.has(entry.id)) continue
      known.add(entry.id)
      added.push(entry)
    }
    if (added.length > 0) {
      this.entries = [...this.entries, ...added].sort(byNewest).slice(0, this.limit)
      this.persist()
      this.emit({ kind: 'reset' })
    }
    return { imported: added.length, skipped: raws.length - added.length }
  }

  /** Cuts the list to the current limit (after the setting changed). */
  applyLimit(): void {
    if (this.entries.length <= this.limit) return
    this.entries = this.entries.slice(0, this.limit)
    this.persist()
    this.emit({ kind: 'reset' })
  }

  onChange(listener: HistoryListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Resolves once every change so far is on disk. */
  async flush(): Promise<void> {
    while (this.writing) await this.writing
  }

  private persist(): void {
    this.dirty = true
    if (!this.writing) this.writing = this.drain()
  }

  private async drain(): Promise<void> {
    try {
      while (this.dirty) {
        this.dirty = false
        // `entries` is never mutated in place, so this array is a stable snapshot.
        await this.store.write(HISTORY_FILE, { version: FILE_VERSION, entries: this.entries })
      }
    } catch (error) {
      console.error('[history] write failed', error)
    } finally {
      this.writing = null
    }
  }

  private emit(change: HistoryChange): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(change)
      } catch (error) {
        console.error('[history] change listener failed', error)
      }
    }
  }
}
