import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/

/** Error codes from fs.rename that are usually transient on Windows (antivirus, indexer). */
const RETRYABLE_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined
}

/**
 * Where a service keeps its JSON documents: `JsonStore` (files in a folder), or in server
 * mode with a shared state database, a MongoDB-backed implementation (src/server/state).
 * Reads return `fallback` when the document does not exist or cannot be parsed.
 */
export interface DocumentStore {
  read(name: string, fallback?: unknown): Promise<unknown>
  write(name: string, value: unknown): Promise<void>
  remove(name: string): Promise<void>
}

/** A folder for `JsonStore`, or any other `DocumentStore`. */
export type DocumentLocation = string | DocumentStore

/** The store of a service constructor's `dir` argument. */
export function documentStoreOf(location: DocumentLocation): DocumentStore {
  return typeof location === 'string' ? new JsonStore(location) : location
}

/**
 * Small JSON file store rooted in one directory (in the app, `userData`).
 *
 * - Reads return the parsed JSON as `unknown`: callers validate the shape.
 * - Writes are atomic (temp file in the same directory, then rename) and serialised per file,
 *   so a crash never leaves a half-written file and concurrent writes cannot interleave.
 * - No Electron imports, so it is unit-testable. Never store secrets here: secrets go
 *   through `safeStorage`.
 */
export class JsonStore implements DocumentStore {
  private readonly queues = new Map<string, Promise<void>>()

  constructor(private readonly dir: string) {}

  /** Absolute path of a file in the store. */
  pathOf(name: string): string {
    if (!FILE_NAME.test(name)) throw new Error(`Invalid store file name: ${name}`)
    return join(this.dir, name)
  }

  /**
   * Reads and parses `name`. Returns `fallback` if the file does not exist or is not valid
   * JSON (a corrupted file must not prevent the app from starting).
   */
  async read(name: string, fallback: unknown = undefined): Promise<unknown> {
    const path = this.pathOf(name)
    // Wait for a pending write of the same file (its failure is reported to the writer).
    await this.queues.get(name)?.catch(() => undefined)
    let text: string
    try {
      text = await readFile(path, 'utf8')
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return fallback
      throw error
    }
    try {
      return JSON.parse(text) as unknown
    } catch {
      return fallback
    }
  }

  /** Atomically writes `value` as pretty-printed JSON. */
  write(name: string, value: unknown): Promise<void> {
    let path: string
    try {
      path = this.pathOf(name)
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)))
    }
    const previous = this.queues.get(name) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => this.writeAtomic(path, value))
    this.queues.set(name, next)
    // Drop the queue entry once settled, unless another write was chained meanwhile.
    void next.then(
      () => this.clearQueue(name, next),
      () => this.clearQueue(name, next)
    )
    return next
  }

  /** Deletes `name`; no error if it does not exist. */
  async remove(name: string): Promise<void> {
    const path = this.pathOf(name)
    await this.queues.get(name)?.catch(() => undefined)
    await rm(path, { force: true })
  }

  private clearQueue(name: string, settled: Promise<void>): void {
    if (this.queues.get(name) === settled) this.queues.delete(name)
  }

  private async writeAtomic(path: string, value: unknown): Promise<void> {
    const text = JSON.stringify(value, null, 2)
    if (text === undefined) throw new Error('Value is not serialisable to JSON')
    await mkdir(this.dir, { recursive: true })
    const temp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    try {
      await writeFile(temp, `${text}\n`, { encoding: 'utf8', flush: true })
      await this.renameWithRetry(temp, path)
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined)
      throw error
    }
  }

  private async renameWithRetry(from: string, to: string): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await rename(from, to)
        return
      } catch (error) {
        const code = errorCode(error)
        if (attempt >= 5 || code === undefined || !RETRYABLE_RENAME_CODES.has(code)) throw error
        await delay(20 * (attempt + 1))
      }
    }
  }
}
