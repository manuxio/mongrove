/**
 * A minimal streaming zip writer (no dependency): entries are deflated one after the other,
 * with sizes and CRC in data descriptors (general purpose flag bit 3), UTF-8 names (bit 11)
 * and no ZIP64 — an entry or the archive past 4 GiB, or more than 65 535 entries, fails.
 */
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { dirname } from 'node:path'
import { createDeflateRaw, crc32 } from 'node:zlib'
import { IMPORT_EXPORT_ERROR_CODES } from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'
import { writeWithBackpressure, type ChunkSink } from './sinks'

const LIMIT_32 = 0xffffffff
const MAX_ENTRIES = 0xffff
const FLAGS = 0x0008 | 0x0800
const METHOD_DEFLATE = 8
const VERSION = 20

interface EntryRecord {
  name: Buffer
  crc: number
  compressed: number
  size: number
  offset: number
}

function tooLarge(): IpcRequestError {
  return new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.zipTooLarge, 'The zip would be too large')
}

/** DOS date and time of a JS date (local time, 2-second resolution). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear())
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  }
}

export class ZipWriter {
  private offset = 0
  private readonly entries: EntryRecord[] = []
  private open = false
  private error: Error | null = null
  private readonly stamp = dosDateTime(new Date())

  private constructor(
    readonly path: string,
    private readonly out: WriteStream
  ) {
    out.on('error', (error) => {
      this.error ??= error
    })
  }

  static async create(path: string): Promise<ZipWriter> {
    await mkdir(dirname(path), { recursive: true })
    const out = createWriteStream(path, { mode: 0o644 })
    await Promise.race([
      once(out, 'open'),
      once(out, 'error').then(([error]) => {
        throw error as Error
      })
    ])
    return new ZipWriter(path, out)
  }

  private async raw(chunk: Buffer): Promise<void> {
    if (this.error) throw this.error
    if (this.offset + chunk.length > LIMIT_32) throw tooLarge()
    this.offset += chunk.length
    await writeWithBackpressure(this.out, chunk)
  }

  /** Starts an entry; close the returned sink before opening the next one. */
  async openEntry(name: string): Promise<ChunkSink> {
    if (this.open) throw new Error('Previous zip entry still open')
    if (this.entries.length >= MAX_ENTRIES) throw tooLarge()
    this.open = true
    const nameBytes = Buffer.from(name.replace(/\\/g, '/'), 'utf8')
    const offset = this.offset
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(VERSION, 4)
    header.writeUInt16LE(FLAGS, 6)
    header.writeUInt16LE(METHOD_DEFLATE, 8)
    header.writeUInt16LE(this.stamp.time, 10)
    header.writeUInt16LE(this.stamp.date, 12)
    // CRC and sizes (14..25) are zero: they follow in the data descriptor.
    header.writeUInt16LE(nameBytes.length, 26)
    header.writeUInt16LE(0, 28)
    await this.raw(Buffer.concat([header, nameBytes]))

    const deflate = createDeflateRaw()
    let crc = 0
    let size = 0
    let compressed = 0
    // Compressed output goes to the file in order, with backpressure.
    let pending: Promise<void> = Promise.resolve()
    deflate.on('data', (chunk: Buffer) => {
      compressed += chunk.length
      deflate.pause()
      pending = pending
        .then(() => this.raw(chunk))
        .then(
          () => {
            deflate.resume()
          },
          (error: unknown) => {
            this.error ??= error instanceof Error ? error : new Error(String(error))
            deflate.destroy(this.error)
          }
        )
    })
    const ended = once(deflate, 'end')

    return {
      get bytes() {
        return size
      },
      write: async (chunk: Buffer): Promise<void> => {
        if (this.error) throw this.error
        size += chunk.length
        if (size > LIMIT_32) throw tooLarge()
        crc = crc32(chunk, crc)
        await writeWithBackpressure(deflate, chunk)
      },
      close: async (): Promise<void> => {
        deflate.end()
        await ended
        await pending
        if (this.error) throw this.error
        const descriptor = Buffer.alloc(16)
        descriptor.writeUInt32LE(0x08074b50, 0)
        descriptor.writeUInt32LE(crc >>> 0, 4)
        descriptor.writeUInt32LE(compressed, 8)
        descriptor.writeUInt32LE(size, 12)
        await this.raw(descriptor)
        this.entries.push({ name: nameBytes, crc: crc >>> 0, compressed, size, offset })
        this.open = false
      }
    }
  }

  /** Writes the central directory and closes the file. */
  async finish(): Promise<void> {
    const start = this.offset
    for (const entry of this.entries) {
      const header = Buffer.alloc(46)
      header.writeUInt32LE(0x02014b50, 0)
      header.writeUInt16LE(VERSION, 4)
      header.writeUInt16LE(VERSION, 6)
      header.writeUInt16LE(FLAGS, 8)
      header.writeUInt16LE(METHOD_DEFLATE, 10)
      header.writeUInt16LE(this.stamp.time, 12)
      header.writeUInt16LE(this.stamp.date, 14)
      header.writeUInt32LE(entry.crc, 16)
      header.writeUInt32LE(entry.compressed, 20)
      header.writeUInt32LE(entry.size, 24)
      header.writeUInt16LE(entry.name.length, 28)
      // Extra, comment, disk, internal attributes: zero.
      header.writeUInt32LE(0, 38)
      header.writeUInt32LE(entry.offset, 42)
      await this.raw(Buffer.concat([header, entry.name]))
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(this.entries.length, 8)
    end.writeUInt16LE(this.entries.length, 10)
    end.writeUInt32LE(this.offset - start, 12)
    end.writeUInt32LE(start, 16)
    await this.raw(end)
    const closed = once(this.out, 'close')
    this.out.end()
    await closed
    if (this.error) throw this.error
  }

  async abort(): Promise<void> {
    this.out.destroy()
    await rm(this.path, { force: true }).catch(() => undefined)
  }
}
