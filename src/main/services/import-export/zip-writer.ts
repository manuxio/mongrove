/**
 * A minimal streaming zip writer (no dependency): entries are deflated one after the other,
 * with sizes and CRC in data descriptors (general purpose flag bit 3) and UTF-8 names
 * (bit 11). ZIP64 records are added only when needed: an entry or an offset past 4 GiB
 * (8-byte data descriptor and a ZIP64 extra field in the central directory), or more than
 * 65,534 entries (ZIP64 end of central directory record and locator). The thresholds can be
 * lowered (tests), which only makes the writer use ZIP64 records earlier.
 */
import { createWriteStream, type WriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { once } from 'node:events'
import { dirname } from 'node:path'
import { createDeflateRaw, crc32 } from 'node:zlib'
import { writeWithBackpressure, type ChunkSink } from './sinks'

const FLAGS = 0x0008 | 0x0800
const METHOD_DEFLATE = 8
const VERSION = 20
const VERSION_ZIP64 = 45
const MAX_32 = 0xffffffff
const MAX_16 = 0xffff
const ZIP64_EXTRA = 0x0001

/** From these values on, ZIP64 records are written. */
export interface ZipLimits {
  /** Sizes and offsets (default 0xFFFFFFFF). */
  size: number
  /** Number of entries (default 0xFFFF). */
  entries: number
}

export const ZIP_LIMITS: Readonly<ZipLimits> = { size: MAX_32, entries: MAX_16 }

interface EntryRecord {
  name: Buffer
  crc: number
  compressed: number
  size: number
  offset: number
}

/** Where the zip bytes go: a file of its own, or another sink (an Excel workbook). */
interface ZipOutput {
  write(chunk: Buffer): Promise<void>
  end(): Promise<void>
  abort(): Promise<void>
}

/** DOS date and time of a JS date (local time, 2-second resolution). */
function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear())
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  }
}

function uint64(value: number): Buffer {
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64LE(BigInt(value))
  return buffer
}

function fileOutput(path: string, out: WriteStream, failed: () => Error | null): ZipOutput {
  return {
    write: (chunk) => writeWithBackpressure(out, chunk),
    async end() {
      const closed = once(out, 'close')
      out.end()
      await closed
      const error = failed()
      if (error) throw error
    },
    async abort() {
      out.destroy()
      await rm(path, { force: true }).catch(() => undefined)
    }
  }
}

export class ZipWriter {
  private offset = 0
  private readonly entries: EntryRecord[] = []
  private open = false
  private error: Error | null = null
  private readonly stamp = dosDateTime(new Date())
  private readonly output: ZipOutput

  private constructor(
    output: (failed: () => Error | null) => ZipOutput,
    private readonly limits: ZipLimits
  ) {
    this.output = output(() => this.error)
  }

  /** A zip file at `path` (missing folders are created). */
  static async create(path: string, limits: ZipLimits = ZIP_LIMITS): Promise<ZipWriter> {
    await mkdir(dirname(path), { recursive: true })
    const out = createWriteStream(path, { mode: 0o644 })
    await Promise.race([
      once(out, 'open'),
      once(out, 'error').then(([error]) => {
        throw error as Error
      })
    ])
    const writer = new ZipWriter((failed) => fileOutput(path, out, failed), limits)
    out.on('error', (error) => {
      writer.error ??= error
    })
    return writer
  }

  /** A zip written into a sink; `finish` does not close the sink, `abort` leaves it as is. */
  static into(sink: ChunkSink, limits: ZipLimits = ZIP_LIMITS): ZipWriter {
    return new ZipWriter(
      () => ({
        write: (chunk) => sink.write(chunk),
        end: () => Promise.resolve(),
        abort: () => Promise.resolve()
      }),
      limits
    )
  }

  private async raw(chunk: Buffer): Promise<void> {
    if (this.error) throw this.error
    this.offset += chunk.length
    await this.output.write(chunk)
  }

  private needs64(value: number): boolean {
    return value >= this.limits.size
  }

  /** Starts an entry; close the returned sink before opening the next one. */
  async openEntry(name: string): Promise<ChunkSink> {
    if (this.open) throw new Error('Previous zip entry still open')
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
    // After an abort the entry may never be closed: its failure must not surface as an
    // unhandled rejection (close() still awaits `ended` and sees it).
    ended.catch(() => undefined)

    return {
      get bytes() {
        return size
      },
      write: async (chunk: Buffer): Promise<void> => {
        if (this.error) throw this.error
        size += chunk.length
        crc = crc32(chunk, crc)
        await writeWithBackpressure(deflate, chunk)
      },
      close: async (): Promise<void> => {
        deflate.end()
        await ended
        await pending
        if (this.error) throw this.error
        // ZIP64 entries have 8-byte sizes in their data descriptor.
        const zip64 = this.needs64(size) || this.needs64(compressed)
        const descriptor = Buffer.alloc(zip64 ? 24 : 16)
        descriptor.writeUInt32LE(0x08074b50, 0)
        descriptor.writeUInt32LE(crc >>> 0, 4)
        if (zip64) {
          descriptor.writeBigUInt64LE(BigInt(compressed), 8)
          descriptor.writeBigUInt64LE(BigInt(size), 16)
        } else {
          descriptor.writeUInt32LE(compressed, 8)
          descriptor.writeUInt32LE(size, 12)
        }
        await this.raw(descriptor)
        this.entries.push({ name: nameBytes, crc: crc >>> 0, compressed, size, offset })
        this.open = false
      }
    }
  }

  private centralHeader(entry: EntryRecord): Buffer {
    const sizes64 = this.needs64(entry.size) || this.needs64(entry.compressed)
    const offset64 = this.needs64(entry.offset)
    const extraValues: Buffer[] = []
    if (sizes64) extraValues.push(uint64(entry.size), uint64(entry.compressed))
    if (offset64) extraValues.push(uint64(entry.offset))
    let extra = Buffer.alloc(0)
    if (extraValues.length > 0) {
      const head = Buffer.alloc(4)
      head.writeUInt16LE(ZIP64_EXTRA, 0)
      head.writeUInt16LE(extraValues.length * 8, 2)
      extra = Buffer.concat([head, ...extraValues])
    }
    const version = extra.length > 0 ? VERSION_ZIP64 : VERSION
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(version, 4)
    header.writeUInt16LE(version, 6)
    header.writeUInt16LE(FLAGS, 8)
    header.writeUInt16LE(METHOD_DEFLATE, 10)
    header.writeUInt16LE(this.stamp.time, 12)
    header.writeUInt16LE(this.stamp.date, 14)
    header.writeUInt32LE(entry.crc, 16)
    header.writeUInt32LE(sizes64 ? MAX_32 : entry.compressed, 20)
    header.writeUInt32LE(sizes64 ? MAX_32 : entry.size, 24)
    header.writeUInt16LE(entry.name.length, 28)
    header.writeUInt16LE(extra.length, 30)
    // Comment, disk, internal attributes: zero.
    header.writeUInt32LE(0, 38)
    header.writeUInt32LE(offset64 ? MAX_32 : entry.offset, 42)
    return Buffer.concat([header, entry.name, extra])
  }

  /** Writes the central directory and closes the file (not a sink given to `into`). */
  async finish(): Promise<void> {
    const start = this.offset
    for (const entry of this.entries) await this.raw(this.centralHeader(entry))
    const size = this.offset - start
    const count = this.entries.length
    const zip64 = count >= this.limits.entries || this.needs64(start) || this.needs64(size)
    if (zip64) {
      const recordOffset = this.offset
      const record = Buffer.alloc(56)
      record.writeUInt32LE(0x06064b50, 0)
      record.writeBigUInt64LE(44n, 4)
      record.writeUInt16LE(VERSION_ZIP64, 12)
      record.writeUInt16LE(VERSION_ZIP64, 14)
      // Disk numbers (16..23): zero.
      record.writeBigUInt64LE(BigInt(count), 24)
      record.writeBigUInt64LE(BigInt(count), 32)
      record.writeBigUInt64LE(BigInt(size), 40)
      record.writeBigUInt64LE(BigInt(start), 48)
      const locator = Buffer.alloc(20)
      locator.writeUInt32LE(0x07064b50, 0)
      locator.writeUInt32LE(0, 4)
      locator.writeBigUInt64LE(BigInt(recordOffset), 8)
      locator.writeUInt32LE(1, 16)
      await this.raw(Buffer.concat([record, locator]))
    }
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(zip64 ? MAX_16 : count, 8)
    end.writeUInt16LE(zip64 ? MAX_16 : count, 10)
    end.writeUInt32LE(zip64 ? MAX_32 : size, 12)
    end.writeUInt32LE(zip64 ? MAX_32 : start, 16)
    await this.raw(end)
    await this.output.end()
    if (this.error) throw this.error
  }

  async abort(): Promise<void> {
    // Stop compressed chunks still queued from being written to the destroyed output.
    this.error ??= new Error('The zip was aborted')
    await this.output.abort()
  }
}
