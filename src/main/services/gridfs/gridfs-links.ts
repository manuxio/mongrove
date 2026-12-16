import { randomBytes } from 'node:crypto'
import type { BucketRef } from '@shared/types/gridfs'

/**
 * Short-lived capability links to GridFS files (features/gridfs.md, "Media and download
 * streaming"): an unguessable token maps, in this process only, to a file of a bucket and to
 * whoever created it. Used by the desktop media protocol and by the server-mode HTTP route.
 */

export type GridFsLinkKind = 'media' | 'download' | 'upload'

export interface GridFsLinkTarget extends BucketRef {
  kind: GridFsLinkKind
  /** The file's `_id` (decoded BSON value); null for uploads (the file does not exist yet). */
  fileId: unknown
  /** Who may use the link: 'desktop', or the server-mode user. */
  owner: string
  /** Server mode: the session that created the link. */
  sessionId?: string
  /** Uploads: name and type of the new file. */
  upload?: { filename: string; contentType: string | null }
}

export interface GridFsLinksOptions {
  /** Time without use after which a media / download link expires (default 1 hour). */
  idleMs?: number
  /** Lifetime of an upload link, which can be used once (default 10 minutes). */
  uploadMs?: number
  /** Most links kept; the least recently used are dropped first (default 2000). */
  capacity?: number
  now?: () => number
}

interface Entry {
  target: GridFsLinkTarget
  expiresAt: number
}

export const DEFAULT_LINK_IDLE_MS = 60 * 60 * 1000
export const DEFAULT_UPLOAD_LINK_MS = 10 * 60 * 1000
export const DEFAULT_LINK_CAPACITY = 2000

/** Tokens are 32 random bytes, base64url (43 characters). */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export function isLinkToken(value: string): boolean {
  return TOKEN_PATTERN.test(value)
}

export class GridFsLinks {
  // A Map keeps insertion order: re-inserting on use makes it least-recently-used order.
  private readonly entries = new Map<string, Entry>()
  private readonly idleMs: number
  private readonly uploadMs: number
  private readonly capacity: number
  private readonly now: () => number

  constructor(options: GridFsLinksOptions = {}) {
    this.idleMs = options.idleMs ?? DEFAULT_LINK_IDLE_MS
    this.uploadMs = options.uploadMs ?? DEFAULT_UPLOAD_LINK_MS
    this.capacity = Math.max(1, options.capacity ?? DEFAULT_LINK_CAPACITY)
    this.now = options.now ?? Date.now
  }

  /** A new token for `target`. */
  create(target: GridFsLinkTarget): string {
    this.sweep()
    const token = randomBytes(32).toString('base64url')
    const lifetime = target.kind === 'upload' ? this.uploadMs : this.idleMs
    this.entries.set(token, { target, expiresAt: this.now() + lifetime })
    while (this.entries.size > this.capacity) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    return token
  }

  /**
   * The target of a live media / download link, extending its life; undefined when unknown,
   * expired, or an upload link (those are only `take`n).
   */
  use(token: string): GridFsLinkTarget | undefined {
    const entry = this.live(token)
    if (!entry || entry.target.kind === 'upload') return undefined
    this.entries.delete(token)
    entry.expiresAt = this.now() + this.idleMs
    this.entries.set(token, entry)
    return entry.target
  }

  /** The target of a live upload link, removing it (one use only). */
  take(token: string): GridFsLinkTarget | undefined {
    const entry = this.live(token)
    if (!entry || entry.target.kind !== 'upload') return undefined
    this.entries.delete(token)
    return entry.target
  }

  /** The target without using the link (tests, diagnostics). */
  peek(token: string): GridFsLinkTarget | undefined {
    return this.live(token)?.target
  }

  /** Drops every link matching `predicate` (a session ended, a connection was removed). */
  forget(predicate: (target: GridFsLinkTarget) => boolean): void {
    for (const [token, entry] of this.entries) {
      if (predicate(entry.target)) this.entries.delete(token)
    }
  }

  get size(): number {
    return this.entries.size
  }

  private live(token: string): Entry | undefined {
    if (!isLinkToken(token)) return undefined
    const entry = this.entries.get(token)
    if (!entry) return undefined
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(token)
      return undefined
    }
    return entry
  }

  private sweep(): void {
    const now = this.now()
    for (const [token, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(token)
    }
  }
}
