/**
 * Desktop downloads and uploads between GridFS and local files (features/gridfs.md):
 * streamed, with throttled progress and cancel. Electron-free: the dialogs that choose the
 * paths live in `src/main/ipc/gridfs-desktop.ts`.
 */
import { createReadStream, createWriteStream } from 'node:fs'
import { access, rm, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { contentTypeFromFilename } from '@shared/gridfs/content-type'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import {
  GRIDFS_ERROR_CODES,
  type BucketRef,
  type GridFsTransferProgress,
  type GridFsTransferResult
} from '@shared/types/gridfs'
import { IpcRequestError } from '../../ipc/errors'
import type { GridFsService, StoredFile } from './gridfs-service'
import { safeFileName } from './media-http'

/** Shortest interval between two progress events of a transfer. */
export const PROGRESS_INTERVAL_MS = 100

export type ProgressSink = (progress: Omit<GridFsTransferProgress, 'transferId'>) => void

export interface TransferOptions {
  signal: AbortSignal
  onProgress?: ProgressSink
  /** Clock for the progress throttle (tests). */
  now?: () => number
}

/** Emits progress at most every `PROGRESS_INTERVAL_MS`, and always the final value. */
function throttled(
  sink: ProgressSink | undefined,
  now: () => number
): { report: (p: Parameters<ProgressSink>[0], force?: boolean) => void } {
  let last = Number.NEGATIVE_INFINITY
  return {
    report(progress, force = false) {
      if (!sink) return
      const t = now()
      if (!force && t - last < PROGRESS_INTERVAL_MS) return
      last = t
      sink(progress)
    }
  }
}

class Counter extends Transform {
  bytes = 0
  constructor(private readonly onBytes: (bytes: number) => void) {
    super()
  }
  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.bytes += chunk.length
    this.onBytes(this.bytes)
    callback(null, chunk)
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/**
 * A path in `folder` for `filename` that does not exist yet and is not in `taken`: the
 * stored name reduced to its last segment, then `name (1).ext`, `name (2).ext`…
 */
export async function uniquePath(
  folder: string,
  filename: string,
  taken: Set<string>
): Promise<string> {
  const name = safeFileName(filename)
  const extension = extname(name)
  const stem = extension ? name.slice(0, -extension.length) : name
  for (let i = 0; ; i++) {
    const candidate = join(folder, i === 0 ? name : `${stem} (${i})${extension}`)
    if (!taken.has(candidate.toLowerCase()) && !(await exists(candidate))) {
      taken.add(candidate.toLowerCase())
      return candidate
    }
  }
}

function cancelled(signal: AbortSignal, error: unknown): boolean {
  return (
    signal.aborted ||
    (error instanceof IpcRequestError && error.code === QUERY_ERROR_CODES.cancelled)
  )
}

/**
 * Writes each file to its path. A cancelled or failed file is removed; the files written
 * before it stay. Resolves `cancelled` when the signal aborts.
 */
export async function downloadToPaths(
  service: GridFsService,
  ref: BucketRef,
  items: readonly { file: StoredFile; path: string }[],
  options: TransferOptions
): Promise<GridFsTransferResult> {
  const progress = throttled(options.onProgress, options.now ?? Date.now)
  let files = 0
  let bytes = 0
  for (const [index, { file, path }] of items.entries()) {
    if (options.signal.aborted) return { status: 'cancelled', files, bytes }
    const report = (done: number, force = false): void =>
      progress.report(
        {
          fileIndex: index,
          fileCount: items.length,
          filename: file.filename,
          bytes: done,
          totalBytes: file.length
        },
        force
      )
    report(0, true)
    const counter = new Counter((done) => report(done))
    try {
      await pipeline(
        service.openRange(ref, file, 0, file.length),
        counter,
        createWriteStream(path),
        { signal: options.signal }
      )
    } catch (error) {
      await rm(path, { force: true }).catch(() => undefined)
      if (cancelled(options.signal, error)) return { status: 'cancelled', files, bytes }
      throw error
    }
    report(counter.bytes, true)
    files++
    bytes += counter.bytes
  }
  return { status: 'done', files, bytes }
}

/**
 * Uploads each local file into the bucket with its base name and a content type guessed
 * from the extension. A cancelled upload removes the chunks of the current file; the files
 * uploaded before it stay.
 */
export async function uploadFromPaths(
  service: GridFsService,
  ref: BucketRef,
  paths: readonly string[],
  options: TransferOptions
): Promise<GridFsTransferResult> {
  const progress = throttled(options.onProgress, options.now ?? Date.now)
  let files = 0
  let bytes = 0
  for (const [index, path] of paths.entries()) {
    if (options.signal.aborted) return { status: 'cancelled', files, bytes }
    const filename = basename(path)
    let size: number
    try {
      size = (await stat(path)).size
    } catch {
      throw new IpcRequestError(GRIDFS_ERROR_CODES.uploadFailed, 'The file cannot be read')
    }
    const report = (done: number, force = false): void =>
      progress.report(
        { fileIndex: index, fileCount: paths.length, filename, bytes: done, totalBytes: size },
        force
      )
    report(0, true)
    try {
      const result = await service.upload(ref, filename, createReadStream(path), {
        contentType: contentTypeFromFilename(filename),
        signal: options.signal,
        onProgress: (done) => report(done)
      })
      report(result.bytes, true)
      files++
      bytes += result.bytes
    } catch (error) {
      if (cancelled(options.signal, error)) return { status: 'cancelled', files, bytes }
      throw error
    }
  }
  return { status: 'done', files, bytes }
}

/** Running transfers of a desktop window, so that `cancelTransfer` reaches only its own. */
export class TransferRegistry {
  private readonly running = new Map<string, AbortController>()

  /** Starts tracking a transfer; fails when the id is already in use. */
  start(owner: number | undefined, transferId: string): AbortController {
    const key = `${owner ?? 0}:${transferId}`
    if (this.running.has(key)) {
      throw new IpcRequestError('errors:ipc.invalidRequest', 'transferId is already in use')
    }
    const controller = new AbortController()
    this.running.set(key, controller)
    return controller
  }

  finish(owner: number | undefined, transferId: string): void {
    this.running.delete(`${owner ?? 0}:${transferId}`)
  }

  /** Aborts the transfer; nothing happens when it already ended. */
  cancel(owner: number | undefined, transferId: string): void {
    this.running.get(`${owner ?? 0}:${transferId}`)?.abort(new Error('Transfer cancelled'))
  }

  /** Aborts every transfer (quit). */
  cancelAll(): void {
    for (const controller of this.running.values()) controller.abort(new Error('Quit'))
  }
}
