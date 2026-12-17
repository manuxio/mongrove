/**
 * Where server-mode stores keep their JSON documents (features/server-replicas.md):
 * - `FileDocumentBackend`: files in the data folder (one replica; the default);
 * - `MongoDocumentBackend` (mongo-documents.ts): the shared state database, so that several
 *   replicas see the same data.
 *
 * Both implement `DocumentStore` (what the desktop services already use) plus what a store
 * needs to stay consistent across replicas: a staleness check, a cross-replica critical
 * section and notifications of changes made by other replicas.
 */
import { join } from 'node:path'
import { IpcRequestError } from '../../main/ipc/errors'
import { JsonStore, type DocumentStore } from '../../main/storage/json-store'

/** i18n key of a write refused because another replica changed the document meanwhile. */
export const STATE_CONFLICT_CODE = 'errors:state.conflict'

/**
 * A write was refused: another replica changed the document since this replica read it.
 * Safe to send to the browser (an `IpcRequestError` with an i18n key). The store reloads the
 * document; trying again works.
 */
export class StateConflictError extends IpcRequestError {
  constructor(readonly document: string) {
    super(STATE_CONFLICT_CODE, 'The data was changed on another replica: try again')
  }
}

export interface ScopeOptions {
  /**
   * Documents written without a revision check (last writer wins), e.g. the window layout of
   * a user, which only the replica holding their browser tab writes.
   */
  lastWriterWins?: readonly string[]
}

export type RemoteChangeListener = (name: string) => void

export interface DocumentBackend extends DocumentStore {
  /** True for the shared (MongoDB) backend. */
  readonly shared: boolean
  /** A view whose names are prefixed with `prefix/` (e.g. `users/<hash>`). */
  scope(prefix: string, options?: ScopeOptions): DocumentBackend
  /**
   * True when the document changed since this process last read or wrote it (always false
   * for files: nobody else writes them).
   */
  isStale(name: string): Promise<boolean>
  /**
   * Runs `fn` while holding a cross-replica lock on `name` (reentrant within the same async
   * call chain). Files: runs `fn` directly (one replica; each store already serialises its
   * own changes).
   */
  exclusive<T>(name: string, fn: () => Promise<T>): Promise<T>
  /**
   * Called with the full name (scope included) of documents that another replica may have
   * changed. Listeners check `isStale` before reloading. Returns an unsubscribe function.
   */
  onRemoteChange(listener: RemoteChangeListener): () => void
}

/** The data-folder backend: JSON files written atomically (`JsonStore`). */
export class FileDocumentBackend implements DocumentBackend {
  readonly shared = false
  private readonly files: JsonStore

  constructor(private readonly dir: string) {
    this.files = new JsonStore(dir)
  }

  read(name: string, fallback?: unknown): Promise<unknown> {
    return this.files.read(name, fallback)
  }

  write(name: string, value: unknown): Promise<void> {
    return this.files.write(name, value)
  }

  remove(name: string): Promise<void> {
    return this.files.remove(name)
  }

  scope(prefix: string): DocumentBackend {
    return new FileDocumentBackend(join(this.dir, ...prefix.split('/')))
  }

  isStale(): Promise<boolean> {
    return Promise.resolve(false)
  }

  exclusive<T>(_name: string, fn: () => Promise<T>): Promise<T> {
    return fn()
  }

  onRemoteChange(): () => void {
    return () => undefined
  }
}
