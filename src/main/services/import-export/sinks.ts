/**
 * Byte sinks of the export writers: a file (optionally gzipped) or one entry of a zip file.
 * Every sink honours backpressure and counts the bytes it was given (uncompressed).
 */
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { dirname } from 'node:path'
import type { Writable } from 'node:stream'
import { createGzip } from 'node:zlib'

export interface ChunkSink {
  write(chunk: Buffer): Promise<void>
  /** Flushes and closes; resolves when the bytes are on disk (or in the zip). */
  close(): Promise<void>
  /** Uncompressed bytes written so far. */
  readonly bytes: number
}

/** Writes to a Writable, waiting for `drain` when its buffer is full. */
export function writeWithBackpressure(stream: Writable, chunk: Buffer): Promise<void> {
  if (stream.destroyed) return Promise.reject(stream.errored ?? new Error('Stream destroyed'))
  if (stream.write(chunk)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const cleanup = (): void => {
      stream.off('drain', onDrain)
      stream.off('close', onClose)
      stream.off('error', onError)
    }
    const onDrain = (): void => {
      cleanup()
      resolve()
    }
    const onClose = (): void => {
      cleanup()
      reject(stream.errored ?? new Error('Stream closed'))
    }
    const onError = (error: Error): void => {
      cleanup()
      reject(error)
    }
    stream.on('drain', onDrain)
    stream.on('close', onClose)
    stream.on('error', onError)
  })
}

/** A file on disk, gzipped when asked. Missing folders are created. */
export class FileSink implements ChunkSink {
  bytes = 0
  private error: Error | null = null

  private constructor(
    readonly path: string,
    private readonly file: WriteStream,
    private readonly head: Writable
  ) {
    const remember = (error: Error): void => {
      this.error ??= error
    }
    file.on('error', remember)
    head.on('error', remember)
  }

  static async open(path: string, gzip: boolean): Promise<FileSink> {
    await mkdir(dirname(path), { recursive: true })
    const file = createWriteStream(path, { mode: 0o644 })
    await Promise.race([
      once(file, 'open'),
      once(file, 'error').then(([error]) => {
        throw error as Error
      })
    ])
    if (!gzip) return new FileSink(path, file, file)
    const gz = createGzip()
    gz.pipe(file)
    return new FileSink(path, file, gz)
  }

  private check(): void {
    if (this.error) throw this.error
  }

  async write(chunk: Buffer): Promise<void> {
    this.check()
    this.bytes += chunk.length
    await writeWithBackpressure(this.head, chunk)
    this.check()
  }

  async close(): Promise<void> {
    this.check()
    const closed = once(this.file, 'close')
    this.head.end()
    await Promise.race([
      closed,
      once(this.file, 'error').then(([error]) => {
        throw error as Error
      })
    ])
    this.check()
  }

  /** Stops writing and deletes the file. */
  async abort(): Promise<void> {
    this.head.destroy()
    this.file.destroy()
    await rm(this.path, { force: true }).catch(() => undefined)
  }
}
