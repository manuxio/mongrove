/**
 * Test helpers of import / export: zip readers to check the zip writer's output, and a
 * document with every BSON type. Not imported by production code.
 */
import { inflateRawSync, crc32 } from 'node:zlib'
import yauzl, { type Entry } from 'yauzl'
import {
  Binary,
  BSONRegExp,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
  type Document
} from 'bson'

export interface ZipEntry {
  name: string
  data: Buffer
}

/** Reads every entry of a zip (central directory → local data), checking the CRCs. */
export function readZip(zip: Buffer): ZipEntry[] {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end === -1) throw new Error('No end of central directory')
  const count = zip.readUInt16LE(end + 10)
  let offset = zip.readUInt32LE(end + 16)
  const entries: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(offset) !== 0x02014b50) throw new Error('Bad central header')
    const crc = zip.readUInt32LE(offset + 16)
    const compressed = zip.readUInt32LE(offset + 20)
    const size = zip.readUInt32LE(offset + 24)
    const nameLength = zip.readUInt16LE(offset + 28)
    const extraLength = zip.readUInt16LE(offset + 30)
    const commentLength = zip.readUInt16LE(offset + 32)
    const local = zip.readUInt32LE(offset + 42)
    const name = zip.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error('Bad local header')
    const localName = zip.readUInt16LE(local + 26)
    const localExtra = zip.readUInt16LE(local + 28)
    const start = local + 30 + localName + localExtra
    const data = inflateRawSync(zip.subarray(start, start + compressed))
    if (data.length !== size) throw new Error(`Size mismatch for ${name}`)
    if (crc32(data) >>> 0 !== crc) throw new Error(`CRC mismatch for ${name}`)
    entries.push({ name, data })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

/** A document with every BSON type the formats must keep. */
export function allTypesDocument(n = 0): Document {
  return {
    _id: new ObjectId(),
    n: new Int32(n),
    int: new Int32(-42),
    long: Long.fromString('9007199254740993'),
    double: new Double(1),
    fraction: new Double(3.25),
    decimal: Decimal128.fromString('12345.6789'),
    date: new Date('2024-05-06T07:08:09.123Z'),
    binary: new Binary(Buffer.from([1, 2, 3, 250]), 0),
    uuid: new UUID('0f8fad5b-d9cb-469f-a165-70867728950e'),
    regex: new BSONRegExp('^ab"c', 'i'),
    timestamp: new Timestamp({ t: 1700000000, i: 5 }),
    min: new MinKey(),
    max: new MaxKey(),
    text: 'héllo "quoted", new\nline; semi',
    yes: true,
    nothing: null,
    array: [new Int32(1), 'two', { three: new Double(3.5) }, [Long.fromNumber(4)]],
    nested: { a: { b: new Int32(1), c: [new Date(0)] }, empty: {} }
  }
}

/** Every entry of a zip read with `yauzl` (an independent reader: ZIP64, CRC and sizes). */
export async function unzipAll(path: string): Promise<Map<string, Buffer>> {
  const zip = await yauzl.openPromise(path, { lazyEntries: true })
  const files = new Map<string, Buffer>()
  await new Promise<void>((resolve, reject) => {
    zip.on('entry', (entry: Entry) => {
      zip
        .openReadStreamPromise(entry)
        .then(async (stream) => {
          const chunks: Buffer[] = []
          for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk)
          files.set(entry.fileName, Buffer.concat(chunks))
          zip.readEntry()
        })
        .catch(reject)
    })
    zip.once('end', () => resolve())
    zip.once('error', reject)
    zip.readEntry()
  })
  return files
}
