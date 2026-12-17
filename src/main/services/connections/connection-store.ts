import { randomUUID } from 'node:crypto'
import { validateConnectionConfig } from '@shared/connections/validate'
import type { ConnectionConfig } from '@shared/types/connection'
import { IpcRequestError } from '../../ipc/errors'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'
import { CONNECTION_ERROR_CODES } from './connection-errors'

export const CONNECTIONS_FILE = 'connections.json'

export type ConnectionsListener = (connections: ConnectionConfig[]) => void

interface ConnectionsFile {
  version: 1
  connections: ConnectionConfig[]
}

/**
 * Saved connections (without secrets), persisted in `connections.json`. Kept in memory after
 * `load()`, so reads are synchronous. Writes are serialised.
 */
export class ConnectionStore {
  private readonly store: DocumentStore
  private items: ConnectionConfig[] = []
  private readonly listeners = new Set<ConnectionsListener>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(dir: DocumentLocation) {
    this.store = documentStoreOf(dir)
  }

  /** Reads the file; invalid entries are skipped (and logged without their content). */
  async load(): Promise<ConnectionConfig[]> {
    const raw = await this.store.read(CONNECTIONS_FILE, null)
    const list = (raw as { connections?: unknown } | null)?.connections
    const items: ConnectionConfig[] = []
    if (Array.isArray(list)) {
      for (const entry of list) {
        try {
          // Connection strings saved before they were limited to STORED_URI_OPTIONS are
          // converted (TLS and authentication options to the settings, secrets dropped).
          const config = validateConnectionConfig(entry, { legacyUri: 'load' })
          if (!items.some((c) => c.id === config.id)) items.push(config)
        } catch (error) {
          console.warn(
            '[connections] skipped an invalid saved connection:',
            (error as Error).message
          )
        }
      }
    }
    this.items = items
    return this.list()
  }

  /**
   * Reads the file again and notifies listeners (server mode: another replica changed it).
   * Queued after this store's pending writes.
   */
  reload(): Promise<void> {
    const result = this.queue
      .catch(() => undefined)
      .then(async () => {
        await this.load()
        this.emit()
      })
    this.queue = result
    return result
  }

  list(): ConnectionConfig[] {
    return this.items.map(clone)
  }

  get(id: string): ConnectionConfig | undefined {
    const found = this.items.find((c) => c.id === id)
    return found ? clone(found) : undefined
  }

  /** Like `get`, but throws `errors:connection.notFound`. */
  require(id: string): ConnectionConfig {
    const found = this.get(id)
    if (!found) throw new IpcRequestError(CONNECTION_ERROR_CODES.notFound, 'Unknown connection')
    return found
  }

  /** Inserts or replaces (by id) an already validated configuration. */
  save(config: ConnectionConfig): Promise<ConnectionConfig> {
    return this.mutate((items) => {
      const index = items.findIndex((c) => c.id === config.id)
      const copy = clone(config)
      if (index === -1) items.push(copy)
      else items[index] = copy
      return clone(copy)
    })
  }

  delete(id: string): Promise<boolean> {
    return this.mutate((items) => {
      const index = items.findIndex((c) => c.id === id)
      if (index === -1) return false
      items.splice(index, 1)
      return true
    })
  }

  /**
   * Copies a connection under a new id (`randomUUID`) and `name` (default: a language-neutral
   * numbered name such as `Name (2)`), right after the original. `lastConnectedAt` is cleared.
   */
  duplicate(id: string, now: Date, name?: string): Promise<ConnectionConfig> {
    return this.mutate((items) => {
      const index = items.findIndex((c) => c.id === id)
      const source = items[index]
      if (!source) {
        throw new IpcRequestError(CONNECTION_ERROR_CODES.notFound, 'Unknown connection')
      }
      const copy = clone(source)
      copy.id = randomUUID()
      copy.name =
        name ??
        numberedName(
          source.name,
          items.map((c) => c.name)
        )
      copy.createdAt = now.toISOString()
      delete copy.lastConnectedAt
      items.splice(index + 1, 0, copy)
      return clone(copy)
    })
  }

  /** Records a successful connection. */
  touch(id: string, when: Date): Promise<void> {
    return this.mutate((items) => {
      const found = items.find((c) => c.id === id)
      if (found) found.lastConnectedAt = when.toISOString()
    })
  }

  onChange(listener: ConnectionsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private mutate<T>(change: (items: ConnectionConfig[]) => T): Promise<T> {
    const run = async (): Promise<T> => {
      const items = this.items.map(clone)
      const result = change(items)
      const file: ConnectionsFile = { version: 1, connections: items }
      await this.store.write(CONNECTIONS_FILE, file)
      this.items = items
      this.emit()
      return result
    }
    const result = this.queue.catch(() => undefined).then(run)
    this.queue = result
    return result
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.list())
      } catch (error) {
        console.error('[connections] change listener failed', error)
      }
    }
  }
}

function clone(config: ConnectionConfig): ConnectionConfig {
  return structuredClone(config)
}

/** `Name (2)`, `Name (3)`… : the first number not already used. `Name (2)` → `Name (3)`. */
export function numberedName(name: string, existing: readonly string[]): string {
  const base = name.replace(/ \(\d+\)$/, '')
  const taken = new Set(existing)
  for (let n = 2; ; n++) {
    const candidate = `${base} (${n})`
    if (!taken.has(candidate)) return candidate
  }
}
