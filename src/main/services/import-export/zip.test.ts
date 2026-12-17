/** Zip writer (ZIP64 with lowered thresholds) and zip reader of imports. */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { IMPORT_EXPORT_ERROR_CODES } from '@shared/types/import-export'
import { gzipSync } from 'node:zlib'
import { indexesOfMetadata, openInput, readIndexMetadata } from './import-job'
import { readZip, unzipAll } from './test-support'
import { MemorySink } from './writers'
import {
  chooseEntry,
  importableEntries,
  isImportableEntry,
  isZipFile,
  MAX_METADATA_BYTES,
  metadataEntryCandidates,
  openZip,
  readEntryBytes
} from './zip-reader'
import { ZipWriter, type ZipLimits } from './zip-writer'

let dir: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-zip-'))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function writeZip(
  path: string,
  files: [string, Buffer][],
  limits?: ZipLimits
): Promise<void> {
  const zip = await ZipWriter.create(path, limits)
  for (const [name, data] of files) {
    const entry = await zip.openEntry(name)
    // Several writes per entry, as the exporters do.
    for (let i = 0; i < data.length; i += 700) await entry.write(data.subarray(i, i + 700))
    await entry.close()
  }
  await zip.finish()
}

const ZIP64_END = Buffer.from([0x50, 0x4b, 0x06, 0x06])
const ZIP64_LOCATOR = Buffer.from([0x50, 0x4b, 0x06, 0x07])
/** Windows' bsdtar (libarchive) reads zip and ZIP64; absent elsewhere. */
const BSDTAR = 'C:\\Windows\\System32\\tar.exe'

describe('zip writer', () => {
  it('writes plain zips without ZIP64 records', async () => {
    const path = join(dir, 'plain.zip')
    const files: [string, Buffer][] = [
      ['a.txt', Buffer.from('hello')],
      ['dir/b.bin', randomBytes(3000)]
    ]
    await writeZip(path, files)
    const bytes = await readFile(path)
    expect(bytes.includes(ZIP64_END)).toBe(false)
    const read = await unzipAll(path)
    expect([...read.keys()]).toEqual(['a.txt', 'dir/b.bin'])
    expect(read.get('dir/b.bin')?.equals(files[1]?.[1] as Buffer)).toBe(true)
    expect(readZip(bytes).map((entry) => entry.name)).toEqual(['a.txt', 'dir/b.bin'])
  })

  it('switches to ZIP64 for large entries, offsets and many entries', async () => {
    const path = join(dir, 'zip64.zip')
    // Random data does not compress: every entry and offset passes the lowered threshold.
    const files: [string, Buffer][] = Array.from({ length: 6 }, (_, i) => [
      `part-${i}.bin`,
      randomBytes(2000 + i)
    ])
    files.push(['small.txt', Buffer.from('x')])
    await writeZip(path, files, { size: 1000, entries: 4 })
    const bytes = await readFile(path)
    expect(bytes.includes(ZIP64_END)).toBe(true)
    expect(bytes.includes(ZIP64_LOCATOR)).toBe(true)
    // The end of central directory record points to the ZIP64 record.
    const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    expect(bytes.readUInt16LE(end + 10)).toBe(0xffff)
    expect(bytes.readUInt32LE(end + 16)).toBe(0xffffffff)

    const read = await unzipAll(path)
    expect([...read.keys()]).toEqual(files.map(([name]) => name))
    for (const [name, data] of files) expect(read.get(name)?.equals(data), name).toBe(true)

    if (process.platform === 'win32' && existsSync(BSDTAR)) {
      const listed = execFileSync(BSDTAR, ['-tf', path], { encoding: 'utf8' })
      expect(listed.trim().split(/\r?\n/)).toEqual(files.map(([name]) => name))
      const part = execFileSync(BSDTAR, ['-xOf', path, 'part-5.bin'])
      expect(part.equals(files[5]?.[1] as Buffer)).toBe(true)
    }
  })

  it('aborts in the middle of an entry without an unhandled rejection', async () => {
    const path = join(dir, 'aborted.zip')
    const zip = await ZipWriter.create(path)
    const entry = await zip.openEntry('big.bin')
    // Incompressible data keeps compressed chunks queued when the abort comes.
    const writes = Promise.allSettled(
      Array.from({ length: 64 }, () => entry.write(randomBytes(64 * 1024)))
    )
    await zip.abort()
    await writes
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(existsSync(path)).toBe(false)
    await expect(entry.close()).rejects.toThrow()
  })

  it('writes into another sink (Excel workbooks)', async () => {
    const sink = new MemorySink()
    const zip = ZipWriter.into(sink)
    const entry = await zip.openEntry('x.xml')
    await entry.write(Buffer.from('<x/>'))
    await entry.close()
    await zip.finish()
    const path = join(dir, 'sink.zip')
    await writeFile(path, sink.buffer())
    expect((await unzipAll(path)).get('x.xml')?.toString()).toBe('<x/>')
  })
})

describe('zip reader', () => {
  let several: string
  let single: string

  beforeAll(async () => {
    several = join(dir, 'several.zip')
    await writeZip(several, [
      ['db/a.ndjson', Buffer.from('{"n":1}\n{"n":2}\n')],
      ['db/a.metadata.json', Buffer.from('{"indexes":[]}')],
      ['db/b.csv', Buffer.from('n\n1\n')],
      ['notes.md', Buffer.from('# not data')],
      ['__MACOSX/db/._b.csv', Buffer.from('junk')]
    ])
    single = join(dir, 'single.zip')
    await writeZip(single, [
      ['only.json', Buffer.from('[{"n":1}]')],
      ['only.metadata.json', Buffer.from('{}')]
    ])
  })

  it('detects zips by content and lists the importable entries', async () => {
    expect(await isZipFile(several)).toBe(true)
    const plain = join(dir, 'plain.json')
    await writeFile(plain, '[]')
    expect(await isZipFile(plain)).toBe(false)
    const zip = await openZip(several)
    try {
      expect(importableEntries(zip)).toEqual(['db/a.ndjson', 'db/b.csv'])
      expect(() => chooseEntry(zip, undefined)).toThrow(
        expect.objectContaining({ code: IMPORT_EXPORT_ERROR_CODES.zipEntryRequired })
      )
      expect(() => chooseEntry(zip, 'missing.json')).toThrow(
        expect.objectContaining({ code: IMPORT_EXPORT_ERROR_CODES.zipEntryUnreadable })
      )
      expect(chooseEntry(zip, 'db/b.csv').fileName).toBe('db/b.csv')
    } finally {
      zip.close()
    }
    expect(isImportableEntry('x/y.bson.gz')).toBe(true)
    expect(isImportableEntry('x/y.metadata.json.gz')).toBe(false)
    expect(metadataEntryCandidates('d/x.bson.gz')).toEqual([
      'd/x.metadata.json',
      'd/x.metadata.json.gz'
    ])
  })

  it('streams the chosen (or only) entry, counting inflated bytes', async () => {
    const counter = { bytes: 0 }
    const opened = await openInput({ path: several, entry: 'db/a.ndjson' }, counter)
    const chunks: Buffer[] = []
    for await (const chunk of opened.stream as AsyncIterable<Buffer>) chunks.push(chunk)
    expect(Buffer.concat(chunks).toString()).toBe('{"n":1}\n{"n":2}\n')
    expect(opened.zip).toEqual({ entry: 'db/a.ndjson', size: 16 })
    expect(counter.bytes).toBe(16)

    const only = await openInput({ path: single }, { bytes: 0 })
    expect(only.zip?.entry).toBe('only.json')
    only.stream.destroy()

    await expect(openInput({ path: several }, { bytes: 0 })).rejects.toMatchObject({
      code: IMPORT_EXPORT_ERROR_CODES.zipEntryRequired
    })
    const empty = join(dir, 'nodata.zip')
    await writeZip(empty, [['readme.txt.md', Buffer.from('x')]])
    await expect(openInput({ path: empty }, { bytes: 0 })).rejects.toMatchObject({
      code: IMPORT_EXPORT_ERROR_CODES.zipNoEntry
    })
    expect((await readEntryBytes(several, 'db/a.metadata.json'))?.toString()).toBe('{"indexes":[]}')
    expect(await readEntryBytes(several, 'nope')).toBeNull()
  })
})

describe('zip and metadata limits', () => {
  it('refuses zips with too many entries and lists a bounded number of entries', async () => {
    const path = join(dir, 'many.zip')
    await writeZip(
      path,
      Array.from({ length: 30 }, (_, i): [string, Buffer] => [`f${i}.json`, Buffer.from('[]')])
    )
    await expect(openZip(path, 29)).rejects.toMatchObject({
      code: IMPORT_EXPORT_ERROR_CODES.fileUnreadable,
      message: 'The zip holds more than 29 entries'
    })
    const zip = await openZip(path, 30)
    try {
      expect(importableEntries(zip, 5)).toEqual([
        'f0.json',
        'f1.json',
        'f2.json',
        'f3.json',
        'f4.json'
      ])
      expect(importableEntries(zip)).toHaveLength(30)
    } finally {
      zip.close()
    }
  })

  it('stops gzip bombs and oversized metadata files', async () => {
    const plain = Buffer.from('{"indexes":[{"v":2,"key":{"a":1},"name":"a_1"}]}')
    expect(indexesOfMetadata(gzipSync(plain))).toHaveLength(1)
    const bomb = gzipSync(Buffer.alloc(MAX_METADATA_BYTES + 1, 0x20))
    expect(bomb.length).toBeLessThan(100_000)
    expect(() => indexesOfMetadata(bomb)).toThrow()
    const big = join(dir, 'big.metadata.json')
    await writeFile(big, Buffer.alloc(MAX_METADATA_BYTES + 1, 0x20))
    await expect(readIndexMetadata(big)).rejects.toThrow('Metadata file too large')
  })
})
