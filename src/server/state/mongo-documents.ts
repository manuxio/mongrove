/**
 * `DocumentBackend` over the shared state database (features/server-replicas.md): each
 * document is one record of the `documents` collection, `_id` = its path (`access.json`,
 * `users/<hash>/settings.json`…), the value kept as JSON text (so any key, `$` or `.`
 * included, round-trips unchanged).
 *
 * Writes are revision-checked: a replica only overwrites the version it last read or wrote.
 * Otherwise the write fails with `StateConflictError` and listeners are told the document
 * changed, so its store reloads it.
 */
import { randomBytes } from 'node:crypto'
import {
  StateConflictError,
  type DocumentBackend,
  type RemoteChangeListener,
  type ScopeOptions
} from './document-backend'
import { isDuplicateKey, type MongoState } from './mongo-state'

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** Shared between the root backend and its scopes. */
interface Shared {
  state: MongoState
  /** Document id → revision this process last read or wrote (null: known not to exist). */
  revs: Map<string, string | null>
  listeners: Set<RemoteChangeListener>
}

export class MongoDocumentBackend implements DocumentBackend {
  readonly shared = true
  private readonly prefix: string
  private readonly lastWriterWins: ReadonlySet<string>

  private constructor(
    private readonly common: Shared,
    prefix: string,
    options: ScopeOptions = {}
  ) {
    this.prefix = prefix
    this.lastWriterWins = new Set(options.lastWriterWins ?? [])
  }

  /** The root backend; it subscribes to the state's change feed. */
  static create(state: MongoState): MongoDocumentBackend {
    const common: Shared = { state, revs: new Map(), listeners: new Set() }
    state.onDocumentChange((id) => {
      for (const listener of [...common.listeners]) listener(id)
    })
    return new MongoDocumentBackend(common, '')
  }

  /** The full id of `name` in this scope. */
  idOf(name: string): string {
    if (!NAME.test(name)) throw new Error(`Invalid document name: ${name}`)
    return `${this.prefix}${name}`
  }

  scope(prefix: string, options?: ScopeOptions): DocumentBackend {
    const parts = prefix.split('/')
    if (parts.some((part) => !NAME.test(part))) throw new Error(`Invalid scope: ${prefix}`)
    return new MongoDocumentBackend(this.common, `${this.prefix}${prefix}/`, options)
  }

  async read(name: string, fallback: unknown = undefined): Promise<unknown> {
    const id = this.idOf(name)
    const record = await this.common.state.documents.findOne({ _id: id })
    this.common.revs.set(id, record ? record.rev : null)
    if (!record || record.json === null) return fallback
    try {
      return JSON.parse(record.json) as unknown
    } catch {
      return fallback
    }
  }

  write(name: string, value: unknown): Promise<void> {
    const json = JSON.stringify(value)
    if (json === undefined) return Promise.reject(new Error('Value is not serialisable to JSON'))
    return this.put(name, json)
  }

  remove(name: string): Promise<void> {
    // A tombstone, so that polling replicas see the removal.
    return this.put(name, null)
  }

  private async put(name: string, json: string | null): Promise<void> {
    const id = this.idOf(name)
    const rev = randomBytes(12).toString('hex')
    const { state, revs } = this.common
    const update = [
      {
        $set: {
          json: { $literal: json },
          rev: { $literal: rev },
          writer: { $literal: state.replicaId },
          updatedAt: '$$NOW'
        }
      }
    ]
    const expected = revs.get(id)
    const checked = expected !== undefined && !this.lastWriterWins.has(name)
    if (!checked) {
      await state.documents.updateOne({ _id: id }, update, { upsert: true })
      revs.set(id, rev)
      return
    }
    try {
      const filter =
        expected === null ? { _id: id, rev: { $exists: false } } : { _id: id, rev: expected }
      const result = await state.documents.updateOne(filter, update, { upsert: true })
      if (result.matchedCount === 0 && result.upsertedCount === 0) throw this.conflict(id)
    } catch (error) {
      if (isDuplicateKey(error)) throw this.conflict(id)
      throw error
    }
    revs.set(id, rev)
  }

  private conflict(id: string): StateConflictError {
    // The store's listener reloads the newer version.
    queueMicrotask(() => {
      for (const listener of [...this.common.listeners]) listener(id)
    })
    return new StateConflictError(id)
  }

  async isStale(name: string): Promise<boolean> {
    const id = this.idOf(name)
    const record = await this.common.state.documents.findOne(
      { _id: id },
      { projection: { rev: 1 } }
    )
    const known = this.common.revs.get(id)
    return (record?.rev ?? null) !== (known ?? null)
  }

  exclusive<T>(name: string, fn: () => Promise<T>): Promise<T> {
    return this.common.state.exclusive(`doc:${this.idOf(name)}`, fn)
  }

  onRemoteChange(listener: RemoteChangeListener): () => void {
    this.common.listeners.add(listener)
    return () => {
      this.common.listeners.delete(listener)
    }
  }
}
