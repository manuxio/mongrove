/**
 * Server mode files of import / export (features/import-export.md, "Server files"):
 * uploads waiting to be imported and exports waiting to be downloaded. Everything lives in
 * `<dataDir>/transfers/` under random names (never user input), belongs to one user, expires
 * after an hour, and the folder is emptied at start.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { IMPORT_EXPORT_ERROR_CODES, type JobDownload } from '@shared/types/import-export'
import { IpcRequestError } from '../../main/ipc/errors'
import type { InputFile } from '../../main/services/import-export/file-ports'

export const TRANSFERS_DIR = 'transfers'
/** Uploads and downloads are deleted this long after their last use. */
export const TRANSFER_TTL_MS = 60 * 60 * 1000
/** Uploads kept per user (the oldest is deleted first). */
export const MAX_UPLOADS_PER_USER = 10
export const MAX_UPLOAD_NAME_LENGTH = 255
/** Uploads of one user receiving at the same time. */
export const MAX_PARALLEL_UPLOADS_PER_USER = 2

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** 32 random bytes, base64url. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/

export class UploadTooLargeError extends Error {
  override readonly name: string = 'UploadTooLargeError'
}

/**
 * Too many uploads of the user are still being received. A subclass of
 * `UploadTooLargeError` so the route answers it the same way (the body is not read).
 */
export class TooManyUploadsError extends UploadTooLargeError {
  override readonly name = 'TooManyUploadsError'
}

/** Uploads of one user still being received, and the bytes they wrote so far. */
interface InFlight {
  count: number
  bytes: number
}

interface UploadEntry {
  sub: string
  name: string
  path: string
  size: number
  expiresAt: number
}

interface DownloadEntry {
  sub: string
  path: string
  fileName: string
  size: number
  expiresAt: number
}

export interface TransferStoreOptions {
  maxUploadBytes: number
  ttlMs?: number
  now?: () => number
}

/** A display name: the last path segment, without control characters, at most 255 chars. */
export function uploadDisplayName(raw: string | null | undefined): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return (clean === '' ? 'upload' : clean).slice(0, MAX_UPLOAD_NAME_LENGTH)
}

export class TransferStore {
  readonly dir: string
  private readonly uploads = new Map<string, UploadEntry>()
  private readonly downloads = new Map<string, DownloadEntry>()
  private readonly inFlight = new Map<string, InFlight>()
  private readonly ttlMs: number
  private readonly now: () => number
  private sweeper: ReturnType<typeof setInterval> | undefined

  constructor(
    dataDir: string,
    private readonly options: TransferStoreOptions
  ) {
    this.dir = join(dataDir, TRANSFERS_DIR)
    this.ttlMs = options.ttlMs ?? TRANSFER_TTL_MS
    this.now = options.now ?? Date.now
  }

  get maxUploadBytes(): number {
    return this.options.maxUploadBytes
  }

  /** Empties the folder (files of a previous run are unreachable anyway). */
  async init(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true })
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
  }

  startSweeping(intervalMs = 60_000): void {
    this.stopSweeping()
    this.sweeper = setInterval(() => void this.sweep(), intervalMs)
    this.sweeper.unref()
  }

  stopSweeping(): void {
    if (this.sweeper !== undefined) clearInterval(this.sweeper)
    this.sweeper = undefined
  }

  /**
   * Streams an upload to disk. Fails with `UploadTooLargeError` past the limit (the partial
   * file is removed). The limit holds per user, not per request: parallel uploads of a user
   * share it (at most `MAX_PARALLEL_UPLOADS_PER_USER` at once, `maxUploadBytes` together),
   * otherwise `TooManyUploadsError`.
   */
  async receive(
    sub: string,
    rawName: string | null,
    body: Readable
  ): Promise<{ id: string; size: number }> {
    const mine = this.inFlight.get(sub) ?? { count: 0, bytes: 0 }
    if (mine.count >= MAX_PARALLEL_UPLOADS_PER_USER) {
      throw new TooManyUploadsError('Too many uploads at once')
    }
    mine.count++
    this.inFlight.set(sub, mine)
    const id = randomUUID()
    const path = join(this.dir, `up-${id}`)
    const limit = this.options.maxUploadBytes
    let size = 0
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length
        mine.bytes += chunk.length
        if (size > limit || mine.bytes > limit) {
          callback(new UploadTooLargeError('Upload too large'))
        } else callback(null, chunk)
      }
    })
    try {
      await pipeline(body, counter, createWriteStream(path, { mode: 0o600 }))
    } catch (error) {
      await rm(path, { force: true }).catch(() => undefined)
      throw error
    } finally {
      // Released on success, error and abort alike.
      mine.count--
      mine.bytes -= size
      if (mine.count === 0) this.inFlight.delete(sub)
    }
    this.uploads.set(id, {
      sub,
      name: uploadDisplayName(rawName),
      path,
      size,
      expiresAt: this.now() + this.ttlMs
    })
    await this.trimUploads(sub)
    return { id, size }
  }

  /** The file of one of the user's uploads (refreshes its expiry). */
  upload(sub: string, id: string): InputFile {
    const entry = ID_PATTERN.test(id) ? this.uploads.get(id) : undefined
    if (!entry || entry.sub !== sub) {
      throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.uploadNotFound, 'Upload not found')
    }
    entry.expiresAt = this.now() + this.ttlMs
    return { path: entry.path, name: entry.name, size: entry.size }
  }

  async removeUpload(sub: string, id: string): Promise<void> {
    const entry = this.uploads.get(id)
    if (!entry || entry.sub !== sub) return
    this.uploads.delete(id)
    await rm(entry.path, { force: true }).catch(() => undefined)
  }

  /** A new path for an export being written. */
  outputPath(): string {
    return join(this.dir, `out-${randomUUID()}`)
  }

  /** Offers a finished export to its user. */
  async registerDownload(sub: string, path: string, fileName: string): Promise<JobDownload> {
    const { size } = await stat(path)
    const token = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + this.ttlMs
    this.downloads.set(token, { sub, path, fileName, size, expiresAt })
    return { token, fileName, size, expiresAt: new Date(expiresAt).toISOString() }
  }

  /** The user's download of a token, or undefined (unknown, expired or someone else's). */
  download(
    sub: string,
    token: string
  ): { path: string; fileName: string; size: number } | undefined {
    if (!TOKEN_PATTERN.test(token)) return undefined
    const entry = this.downloads.get(token)
    if (!entry || entry.sub !== sub || entry.expiresAt <= this.now()) return undefined
    return { path: entry.path, fileName: entry.fileName, size: entry.size }
  }

  async removeDownload(token: string): Promise<void> {
    const entry = this.downloads.get(token)
    if (!entry) return
    this.downloads.delete(token)
    await rm(entry.path, { force: true }).catch(() => undefined)
  }

  /** Deletes expired uploads and downloads. */
  async sweep(): Promise<void> {
    const now = this.now()
    for (const [id, entry] of [...this.uploads]) {
      if (entry.expiresAt <= now) {
        this.uploads.delete(id)
        await rm(entry.path, { force: true }).catch(() => undefined)
      }
    }
    for (const [token, entry] of [...this.downloads]) {
      if (entry.expiresAt <= now) await this.removeDownload(token)
    }
  }

  /** Deletes everything (shutdown). */
  async close(): Promise<void> {
    this.stopSweeping()
    this.uploads.clear()
    this.downloads.clear()
    this.inFlight.clear()
    await rm(this.dir, { recursive: true, force: true }).catch(() => undefined)
  }

  private async trimUploads(sub: string): Promise<void> {
    const mine = [...this.uploads.entries()].filter(([, entry]) => entry.sub === sub)
    for (const [id] of mine.slice(0, Math.max(0, mine.length - MAX_UPLOADS_PER_USER))) {
      await this.removeUpload(sub, id)
    }
  }
}
