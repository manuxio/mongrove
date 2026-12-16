/** Pure parts of import / export: CSV values, readers, zip writer, path grants, file names. */
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  Binary,
  BSON,
  BSONRegExp,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  ObjectId,
  Timestamp,
  UUID
} from 'bson'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { IMPORT_EXPORT_ERROR_CODES } from '@shared/types/import-export'
import { cellText, collectPaths, inferCell, setPath, valueAtPath } from './csv-values'
import { namespaceFileNames, safeFileName, siblingMetadataPath } from './file-names'
import { PathGrants } from './path-grants'
import {
  detectDelimiter,
  readBson,
  readCsv,
  readJson,
  readNdjson,
  type ReadItem,
  type ReaderInfo
} from './readers'
import { readZip } from './test-support'
import { ZipWriter } from './zip-writer'

/** A stream of the text cut in pieces of `size` characters (tests chunk boundaries). */
function chunks(text: string | Buffer, size = 3): AsyncIterable<Buffer> {
  const bytes = typeof text === 'string' ? Buffer.from(text, 'utf8') : text
  const parts: Buffer[] = []
  for (let i = 0; i < bytes.length; i += size) parts.push(bytes.subarray(i, i + size))
  return Readable.from(parts)
}

async function collect(items: AsyncIterable<ReadItem>): Promise<ReadItem[]> {
  const all: ReadItem[] = []
  for await (const item of items) all.push(item)
  return all
}

const documentsOf = (items: ReadItem[]): unknown[] =>
  items.flatMap((item) => (item.kind === 'document' ? [item.document] : []))

describe('CSV values', () => {
  it('renders every BSON type as text', () => {
    expect(cellText('a', 'iso')).toBe('a')
    expect(cellText(null, 'iso')).toBe('')
    expect(cellText(undefined, 'iso')).toBe('')
    expect(cellText(true, 'iso')).toBe('true')
    expect(cellText(new Int32(5), 'iso')).toBe('5')
    expect(cellText(new Double(1), 'iso')).toBe('1')
    expect(cellText(Long.fromString('9007199254740993'), 'iso')).toBe('9007199254740993')
    expect(cellText(Decimal128.fromString('1.50'), 'iso')).toBe('1.50')
    expect(cellText(new ObjectId('6ad1f7c6000000000000a981'), 'iso')).toBe(
      '6ad1f7c6000000000000a981'
    )
    const date = new Date('2026-01-02T03:04:05.006Z')
    expect(cellText(date, 'iso')).toBe('2026-01-02T03:04:05.006Z')
    expect(cellText(date, 'epochMillis')).toBe(String(date.getTime()))
    expect(cellText(new UUID('0f8fad5b-d9cb-469f-a165-70867728950e'), 'iso')).toBe(
      '0f8fad5b-d9cb-469f-a165-70867728950e'
    )
    expect(cellText(new Binary(Buffer.from([1, 2, 3])), 'iso')).toBe('AQID')
    expect(cellText(new BSONRegExp('^a', 'i'), 'iso')).toBe('/^a/i')
    expect(cellText(new Timestamp({ t: 1, i: 2 }), 'iso')).toBe('{"$timestamp":{"t":1,"i":2}}')
    expect(cellText(new MaxKey(), 'iso')).toBe('{"$maxKey":1}')
    expect(cellText([1, { a: new Int32(2) }], 'iso')).toBe('[1,{"a":2}]')
  })

  it('finds dotted paths in order and reads them', () => {
    const document = { a: 1, b: { c: 2, d: { e: 3 } }, f: [1], g: {} }
    expect(collectPaths([document, { z: 1, a: 2 }], true)).toEqual([
      'a',
      'b.c',
      'b.d.e',
      'f',
      'g',
      'z'
    ])
    expect(collectPaths([document], false)).toEqual(['a', 'b', 'f', 'g'])
    expect(valueAtPath(document, 'b.d.e')).toBe(3)
    expect(valueAtPath(document, 'b.x')).toBeUndefined()
    expect(valueAtPath({ 'a.b': 1 }, 'a.b')).toBe(1)
  })

  it('infers types from cell text', () => {
    expect(inferCell('42')).toEqual(new Int32(42))
    expect(inferCell('-3000000000')).toEqual(Long.fromString('-3000000000'))
    expect(inferCell('99999999999999999999')).toEqual(new Double(1e20))
    expect(inferCell('1.5e3')).toEqual(new Double(1500))
    expect(inferCell('007')).toBe('007')
    expect(inferCell('true')).toBe(true)
    expect(inferCell('null')).toBeNull()
    expect(inferCell('2024-02-03')).toEqual(new Date('2024-02-03T00:00:00Z'))
    expect(inferCell('2024-02-03T04:05:06+02:00')).toEqual(new Date('2024-02-03T02:05:06Z'))
    expect(inferCell('2024-13-45')).toBe('2024-13-45')
    expect(inferCell('6AD1F7C6000000000000A981')).toEqual(new ObjectId('6ad1f7c6000000000000a981'))
    expect(inferCell('{"$numberLong":"5"}')).toEqual(Long.fromNumber(5))
    expect(inferCell('[1,"a"]')).toEqual([new Int32(1), 'a'])
    expect(inferCell('{not json}')).toBe('{not json}')
    expect(inferCell('hello')).toBe('hello')
  })

  it('builds sub-documents from dotted names, safely', () => {
    const document = {}
    setPath(document, 'a.b', 1)
    setPath(document, 'a.c', 2)
    setPath(document, '__proto__.polluted', 3)
    setPath(document, 'x..y', 4)
    expect(document).toEqual({ a: { b: 1, c: 2 }, ['__proto__']: { polluted: 3 }, 'x..y': 4 })
    expect(({} as { polluted?: number }).polluted).toBeUndefined()
    expect(Object.getPrototypeOf(document)).toBe(Object.prototype)
  })
})

describe('readers', () => {
  it('reads a JSON array across chunk boundaries, with strings holding brackets', async () => {
    const text =
      '\uFEFF[\n {"a": "x]}{\\"", "b": [1, {"c": 2}]},\n {"$oid-free": {"$numberLong": "7"}}\n]\n'
    const items = await collect(readJson(chunks(text, 2)))
    expect(documentsOf(items)).toEqual([
      { a: 'x]}{"', b: [new Int32(1), { c: new Int32(2) }] },
      { '$oid-free': Long.fromNumber(7) }
    ])
    expect(items.map((item) => (item.kind === 'document' ? item.line : 0))).toEqual([2, 3])
  })

  it('reads concatenated documents and reports values that are not documents', async () => {
    const items = await collect(readJson(chunks('{"a":1} {"a":2}\n,{"a":3}', 4)))
    expect(documentsOf(items)).toHaveLength(3)
    const errors = await collect(readJson(chunks('[{"a":1}, 5, "x", [1], {"b":}]')))
    expect(errors.map((item) => (item.kind === 'error' ? item.error.code : 'doc'))).toEqual([
      'doc',
      IMPORT_EXPORT_ERROR_CODES.notADocument,
      IMPORT_EXPORT_ERROR_CODES.notADocument,
      IMPORT_EXPORT_ERROR_CODES.notADocument,
      IMPORT_EXPORT_ERROR_CODES.invalidJson
    ])
    const open = await collect(readJson(chunks('[{"a":1}')))
    expect(open.at(-1)).toMatchObject({
      kind: 'error',
      error: { message: 'The array is not closed' }
    })
  })

  it('reads NDJSON lines, skipping blank ones, with CRLF', async () => {
    const items = await collect(readNdjson(chunks('{"a":1}\r\n\r\n{"a":\n{"a":3}', 5)))
    expect(items).toEqual([
      { kind: 'document', document: { a: new Int32(1) }, index: 1, line: 1 },
      {
        kind: 'error',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- asymmetric matcher
        error: expect.objectContaining({
          index: 2,
          line: 3,
          code: IMPORT_EXPORT_ERROR_CODES.invalidJson
        })
      },
      { kind: 'document', document: { a: new Int32(3) }, index: 3, line: 4 }
    ])
  })

  it('reads BSON documents split anywhere and refuses bad lengths', async () => {
    const one = BSON.serialize({ a: new Int32(1), d: new Double(2) })
    const two = BSON.serialize({ b: 'two' })
    const items = await collect(readBson(chunks(Buffer.concat([one, two]), 5)))
    expect(documentsOf(items)).toEqual([{ a: new Int32(1), d: new Double(2) }, { b: 'two' }])
    const bad = Buffer.alloc(8)
    bad.writeInt32LE(3, 0)
    await expect(collect(readBson(chunks(bad)))).rejects.toMatchObject({
      code: IMPORT_EXPORT_ERROR_CODES.invalidBson
    })
  })

  it('reads CSV with quotes, line breaks and detected delimiters', async () => {
    const csv = 'name;note;n\n"A;1";"line\nbreak";5\nB;"say ""hi""";\n'
    const info: ReaderInfo = {}
    const items = await collect(
      readCsv(
        chunks(csv, 4),
        { delimiter: 'auto', header: true, types: 'infer', ignoreEmpty: true },
        info
      )
    )
    expect(info).toEqual({ delimiter: ';', fields: ['name', 'note', 'n'] })
    expect(documentsOf(items)).toEqual([
      { name: 'A;1', note: 'line\nbreak', n: new Int32(5) },
      { name: 'B', note: 'say "hi"' }
    ])
    expect(detectDelimiter('a|b|"c,d"')).toBe('|')
    expect(detectDelimiter('single')).toBe(',')
  })
})

describe('zip writer', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mongrove-zip-'))
  })

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('writes entries that read back with sizes and CRCs', async () => {
    const path = join(dir, 'out.zip')
    const zip = await ZipWriter.create(path)
    const big = Buffer.alloc(3 * 1024 * 1024, 'abcdefgh')
    const first = await zip.openEntry('db/è.json')
    for (let i = 0; i < big.length; i += 65536) await first.write(big.subarray(i, i + 65536))
    await first.close()
    const second = await zip.openEntry('db\\empty.csv')
    await second.close()
    await zip.finish()
    const entries = readZip(await readFile(path))
    expect(entries.map((entry) => entry.name)).toEqual(['db/è.json', 'db/empty.csv'])
    expect(entries[0]?.data.equals(big)).toBe(true)
    expect(entries[1]?.data.length).toBe(0)
  })
})

describe('file names and grants', () => {
  it('makes names safe and unique', () => {
    expect(safeFileName('a/b:c*?')).toBe('a_b_c__')
    expect(safeFileName('..')).toBe('_')
    expect(safeFileName('con')).toBe('_con')
    expect(safeFileName('trailing.')).toBe('trailing_')
    expect(
      namespaceFileNames(
        [
          { database: 'd', collection: 'A:b' },
          { database: 'd', collection: 'a?b' }
        ],
        'csv',
        true
      )
    ).toEqual([
      { data: 'd/A_b.csv.gz', metadata: 'd/A_b.metadata.json.gz' },
      { data: 'd/a_b-2.csv.gz', metadata: 'd/a_b-2.metadata.json.gz' }
    ])
    expect(siblingMetadataPath('/x/c.bson.gz', true)).toBe('/x/c.metadata.json.gz')
    expect(siblingMetadataPath('/x/c.dump', false)).toBe('/x/c.dump.metadata.json')
  })

  it('allows only granted paths of the granted kind', () => {
    const grants = new PathGrants(true)
    grants.grant('C:/Data/Out.json', 'write')
    expect(grants.allows('c:/data/out.json', 'write')).toBe(true)
    expect(grants.allows('c:/data/out.json', 'read')).toBe(false)
    expect(grants.allows('c:/data/other.json', 'write')).toBe(false)
    expect(grants.allows('c:/data/x/../out.json', 'write')).toBe(true)
  })
})
