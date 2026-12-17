import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { BSON, Binary, Double, EJSON, Int32, Long, ObjectId, type Document } from 'bson'
import type { Collection } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { AGGREGATION_ERROR_CODES } from '@shared/aggregation/error-codes'
import {
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_IMPORT_OPTIONS,
  IMPORT_EXPORT_ERROR_CODES,
  type DataFormat,
  type ExportOptions,
  type ExportRequest,
  type ImportOptions,
  type JobInfo
} from '@shared/types/import-export'
import { validateExportOptions } from '../../ipc/import-export'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { DesktopFilePorts } from './file-ports'
import { ImportExportService } from './import-export-service'
import { JobManager } from './job-manager'
import { PathGrants } from './path-grants'
import { allTypesDocument, readZip } from './test-support'
import { ZipWriter } from './zip-writer'

const DB = 'iodb'
const OWNER = 'local'
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

let env: TestServer
let dir: string
let grants: PathGrants
let jobs: JobManager
let service: ImportExportService
let typed = false
let counter = 0
const changes: JobInfo[] = []
let onChange: ((job: JobInfo) => void) | null = null

const coll = (name: string): Collection<Document> => env.client.db(DB).collection(name)
const unique = (prefix: string): string => `${prefix}_${++counter}`
const file = (name: string): string => join(dir, name)

function exportOptions(patch: Partial<ExportOptions> = {}): ExportOptions {
  return { ...DEFAULT_EXPORT_OPTIONS, ...patch }
}

function importOptions(patch: Partial<ImportOptions> = {}): ImportOptions {
  return { ...DEFAULT_IMPORT_OPTIONS, ...patch }
}

async function finished(jobId: string): Promise<JobInfo> {
  await jobs.idle()
  const job = jobs.get(OWNER, jobId)
  if (!job) throw new Error('job not found')
  return job
}

async function runExport(
  request: Omit<ExportRequest, 'connectionId' | 'options'> & { options?: Partial<ExportOptions> }
): Promise<JobInfo> {
  const { jobId } = await service.startExport(OWNER, {
    connectionId: TEST_CONNECTION_ID,
    ...request,
    options: exportOptions(request.options)
  })
  return finished(jobId)
}

async function exportCollection(
  collection: string,
  format: DataFormat,
  options: Partial<ExportOptions> = {},
  path = file(`${unique(collection)}.${format}`)
): Promise<{ job: JobInfo; path: string }> {
  grants.grant(path, 'write')
  const job = await runExport({
    source: { kind: 'namespaces', namespaces: [{ database: DB, collection }] },
    format,
    target: { kind: 'file', path },
    options
  })
  return { job, path }
}

async function importFile(
  path: string,
  collection: string,
  format: DataFormat,
  options: Partial<ImportOptions> = {},
  confirmName?: string
): Promise<JobInfo> {
  grants.grant(path, 'read')
  const { jobId } = await service.startImport(OWNER, {
    connectionId: TEST_CONNECTION_ID,
    database: DB,
    collection,
    file: { kind: 'path', path },
    format,
    options: importOptions(options),
    ...(confirmName !== undefined ? { confirmName } : {})
  })
  return finished(jobId)
}

/** Every document, read keeping types, as canonical EJSON (sorted by `n`). */
async function canonical(collection: string): Promise<string[]> {
  const documents = await coll(collection).find({}, PRESERVE_TYPES).sort({ n: 1 }).toArray()
  return documents.map((document) => EJSON.stringify(document, { relaxed: false }))
}

beforeAll(async () => {
  env = await startTestServer()
  dir = await mkdtemp(join(tmpdir(), 'mongrove-io-'))
  grants = new PathGrants()
  jobs = new JobManager({
    throttleMs: 0,
    events: {
      changed: (_owner, job) => {
        changes.push(job)
        onChange?.(job)
      },
      removed: () => undefined
    }
  })
  service = new ImportExportService({
    jobs,
    files: new DesktopFilePorts(grants),
    providerFor: () => env.provider,
    typedConfirmationRequired: () => typed
  })
})

afterAll(async () => {
  await jobs.closeAll()
  await env.stop()
  await rm(dir, { recursive: true, force: true })
})

beforeEach(() => {
  typed = false
  onChange = null
  changes.length = 0
})

describe('round trips keep every BSON type', () => {
  const source = 'alltypes'

  beforeAll(async () => {
    await coll(source).insertMany([allTypesDocument(1), allTypesDocument(2), allTypesDocument(3)])
  })

  it.each([
    ['json', { ejson: 'canonical' }],
    ['json', { ejson: 'canonical', pretty: true }],
    ['ndjson', { ejson: 'canonical' }],
    ['bson', {}],
    ['ndjson', { ejson: 'canonical', compression: 'gzip' }],
    ['bson', { compression: 'gzip' }],
    ['ndjson', { ejson: 'canonical', compression: 'zip' }],
    ['csv', { compression: 'zip' }],
    ['bson', { compression: 'zip' }]
  ] as [DataFormat, Partial<ExportOptions>][])('%s %j', async (format, options) => {
    const { job, path } = await exportCollection(source, format, options)
    expect(job.state).toBe('done')
    expect(job.result?.documents).toBe(3)
    if (options.compression === 'gzip') expect((await readFile(path))[0]).toBe(0x1f)
    if (options.compression === 'zip')
      expect((await readFile(path)).readUInt32LE(0)).toBe(0x04034b50)
    // CSV is text: only the number of documents survives the round trip.
    if (format === 'csv') {
      const target = unique('rtcsv')
      const imported = await importFile(path, target, format)
      expect(imported.result?.inserted).toBe(3)
      return
    }
    const target = unique('rt')
    const imported = await importFile(path, target, format)
    expect(imported.state, JSON.stringify(imported.error)).toBe('done')
    expect(imported.result?.inserted).toBe(3)
    expect(await canonical(target)).toEqual(await canonical(source))
  })

  it('relaxed JSON is readable and imports numbers and dates', async () => {
    const { path } = await exportCollection(source, 'json', { ejson: 'relaxed' })
    const text = await readFile(path, 'utf8')
    expect(text.startsWith('[\n{')).toBe(true)
    expect(text).toContain('"fraction":3.25')
    expect(text).toContain('"date":{"$date":"2024-05-06T07:08:09.123Z"}')
    const target = unique('relaxed')
    expect((await importFile(path, target, 'json')).state).toBe('done')
    const [first] = await coll(target).find({}, PRESERVE_TYPES).sort({ n: 1 }).toArray()
    // (`_bsontype`: the driver may load its own copy of the bson classes.)
    expect((first?.['fraction'] as Double | undefined)?._bsontype).toBe('Double')
    expect(first?.['date']).toEqual(new Date('2024-05-06T07:08:09.123Z'))
    expect((first?.['uuid'] as Binary | undefined)?._bsontype).toBe('Binary')
  })

  it('BSON is mongodump compatible, with a metadata file of indexes', async () => {
    await coll(source).createIndex({ text: 1 }, { name: 'text_1' })
    const { path } = await exportCollection(source, 'bson', { metadata: true })
    const bytes = await readFile(path)
    expect(bytes.readInt32LE(0)).toBe(
      BSON.calculateObjectSize((await coll(source).findOne({}, PRESERVE_TYPES))!)
    )
    const metadata = EJSON.parse(
      await readFile(path.replace(/\.bson$/, '.metadata.json'), 'utf8')
    ) as Document
    expect(metadata['collectionName']).toBe(source)
    expect(metadata['type']).toBe('collection')
    const names = (metadata['indexes'] as Document[]).map((index) => index['name'] as string)
    expect(names).toEqual(expect.arrayContaining(['_id_', 'text_1']))

    const target = unique('restored')
    const job = await importFile(path, target, 'bson', { restoreIndexes: true })
    expect(job.result?.indexesCreated).toBe(1)
    const indexes = await coll(target).indexes()
    expect(indexes.map((index) => index.name)).toContain('text_1')
  })
})

describe('CSV', () => {
  const source = 'csvsource'

  beforeAll(async () => {
    await coll(source).insertMany([
      {
        _id: new ObjectId('6ad1f7c6000000000000a981'),
        n: new Int32(1),
        name: 'Ann; "the" first',
        caller: { number: '+39 06', name: 'Ann' },
        legs: [1, 2],
        cost: new Double(0.0412),
        big: Long.fromString('9007199254740993'),
        at: new Date('2026-12-14T09:12:44Z'),
        ok: true,
        zip: '007'
      },
      { _id: new ObjectId('6ad1f7c6000000000000a982'), n: new Int32(2), name: 'Bob', extra: 'x' }
    ])
  })

  it('exports flattened columns, quotes and BSON values', async () => {
    const { path } = await exportCollection(source, 'csv', { delimiter: ';' })
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n')
    expect(lines[0]).toBe('_id;n;name;caller.number;caller.name;legs;cost;big;at;ok;zip;extra')
    expect(lines[1]).toBe(
      '6ad1f7c6000000000000a981;1;"Ann; ""the"" first";+39 06;Ann;[1,2];0.0412;9007199254740993;2026-12-14T09:12:44.000Z;true;007;'
    )
    expect(lines[2]).toBe('6ad1f7c6000000000000a982;2;Bob;;;;;;;;;x')
  })

  it('exports the chosen fields only, without header, epoch dates, not flattened', async () => {
    const { path } = await exportCollection(source, 'csv', {
      fields: ['name', 'caller', 'at'],
      header: false,
      flatten: false,
      dates: 'epochMillis'
    })
    const lines = (await readFile(path, 'utf8')).trimEnd().split('\n')
    expect(lines[0]).toBe(
      `"Ann; ""the"" first","{""number"":""+39 06"",""name"":""Ann""}",${Date.parse('2026-12-14T09:12:44Z')}`
    )
    expect(lines).toHaveLength(2)
  })

  it('imports with type detection: numbers, dates, ObjectIds, JSON cells, dotted names', async () => {
    const { path } = await exportCollection(source, 'csv')
    const target = unique('csvin')
    const job = await importFile(path, target, 'csv', { types: 'infer' })
    expect(job.state).toBe('done')
    const [ann, bob] = await coll(target).find({}, PRESERVE_TYPES).sort({ n: 1 }).toArray()
    expect(ann?.['_id']).toEqual(new ObjectId('6ad1f7c6000000000000a981'))
    expect(ann?.['n']).toEqual(new Int32(1))
    expect(ann?.['cost']).toEqual(new Double(0.0412))
    expect(ann?.['big']).toEqual(Long.fromString('9007199254740993'))
    expect(ann?.['at']).toEqual(new Date('2026-12-14T09:12:44Z'))
    expect(ann?.['ok']).toBe(true)
    expect(ann?.['zip']).toBe('007')
    expect(ann?.['caller']).toEqual({ number: '+39 06', name: 'Ann' })
    expect(ann?.['legs']).toEqual([new Int32(1), new Int32(2)])
    expect(ann?.['name']).toBe('Ann; "the" first')
    // Empty cells are left out.
    expect(bob && 'caller' in bob).toBe(false)
  })

  it('keeps text when asked, and empty cells when not ignored', async () => {
    const path = file('text.csv')
    await writeFile(path, 'a,b,c\n1,,true\n')
    const target = unique('csvtext')
    await importFile(path, target, 'csv', { types: 'string', ignoreEmpty: false })
    const [doc] = await coll(target)
      .find({}, { projection: { _id: 0 } })
      .toArray()
    expect(doc).toEqual({ a: '1', b: '', c: 'true' })
  })

  it('detects the delimiter and names columns without a header', async () => {
    const path = file('tabs.tsv')
    await writeFile(path, '1\tx\n2\ty\n')
    grants.grant(path, 'read')
    const preview = await service.previewImport(OWNER, {
      file: { kind: 'path', path },
      format: 'csv',
      options: { delimiter: 'auto', header: false, types: 'infer', ignoreEmpty: true }
    })
    expect(preview.delimiter).toBe('\t')
    expect(preview.fields).toEqual(['field1', 'field2'])
    expect(fromIpc(preview.documents)).toEqual([
      { field1: new Int32(1), field2: 'x' },
      { field1: new Int32(2), field2: 'y' }
    ])
  })
})

describe('import modes and errors', () => {
  it('upserts by _id and by key fields', async () => {
    const target = unique('upsert')
    await env.client
      .db(DB)
      .collection<{ _id: Int32; code: string; v: string }>(target)
      .insertMany([
        { _id: new Int32(1), code: 'a', v: 'old' },
        { _id: new Int32(2), code: 'b', v: 'old' }
      ])
    const byId = file(`${target}.ndjson`)
    await writeFile(
      byId,
      '{"_id":1,"code":"a","v":"new"}\n{"_id":3,"code":"c","v":"new"}\n{"code":"d"}\n'
    )
    const job = await importFile(byId, target, 'ndjson', { mode: 'upsert' })
    expect(job.result).toMatchObject({ matched: 1, upserted: 1, inserted: 1, modified: 1 })
    expect(await coll(target).countDocuments()).toBe(4)

    const byCode = file(`${target}-code.ndjson`)
    await writeFile(byCode, '{"code":"b","v":"by code"}\n{"v":"no code"}\n')
    const second = await importFile(byCode, target, 'ndjson', {
      mode: 'upsert',
      upsertKeys: ['code']
    })
    expect(second.result?.matched).toBe(1)
    expect(second.result?.failed).toBe(1)
    expect(second.result?.errors[0]).toMatchObject({
      index: 2,
      line: 2,
      code: IMPORT_EXPORT_ERROR_CODES.missingKey
    })
    expect(await coll(target).findOne({ code: 'b' })).toMatchObject({ _id: 2, v: 'by code' })
  })

  it('drops then inserts, with the typed confirmation on protected connections', async () => {
    const target = unique('drop')
    await coll(target).insertMany([{ old: 1 }, { old: 2 }])
    const path = file(`${target}.json`)
    await writeFile(path, '[{"fresh":1}]')
    typed = true
    await expect(
      service.startImport(OWNER, {
        connectionId: TEST_CONNECTION_ID,
        database: DB,
        collection: target,
        file: { kind: 'path', path },
        format: 'json',
        options: importOptions({ mode: 'dropInsert' })
      })
    ).rejects.toMatchObject({ code: IMPORT_EXPORT_ERROR_CODES.confirmationRequired })
    expect(await coll(target).countDocuments()).toBe(2)
    const job = await importFile(path, target, 'json', { mode: 'dropInsert' }, target)
    expect(job.state).toBe('done')
    expect(
      await coll(target)
        .find({}, { projection: { _id: 0 } })
        .toArray()
    ).toEqual([{ fresh: 1 }])
  })

  it('never drops when the file has no readable document', async () => {
    const target = unique('nodrop')
    await coll(target).insertOne({ keep: true })
    const path = file(`${target}.json`)
    await writeFile(path, '[1, 2]')
    const job = await importFile(path, target, 'json', { mode: 'dropInsert' })
    expect(job.result?.failed).toBe(2)
    expect(await coll(target).countDocuments()).toBe(1)
  })

  it('continues after errors and reports them; or stops at the first', async () => {
    const path = file('errors.ndjson')
    await writeFile(path, '{"_id":1}\n{"_id":\n{"_id":1}\n{"_id":2}\n')
    const target = unique('continue')
    const job = await importFile(path, target, 'ndjson')
    expect(job.state).toBe('done')
    expect(job.result).toMatchObject({ documents: 4, inserted: 2, failed: 2 })
    expect(job.result?.errors[0]).toMatchObject({
      line: 2,
      code: IMPORT_EXPORT_ERROR_CODES.invalidJson
    })
    expect(job.result?.errors[1]?.message).toMatch(/duplicate key/)
    // The index and the duplicated value travel with the error.
    expect(job.result?.errors[1]?.details).toEqual({
      indexName: '_id_',
      keyPattern: { _id: { $numberInt: '1' } },
      keyValue: { _id: { $numberInt: '1' } }
    })

    const stopped = await importFile(path, unique('stop'), 'ndjson', { stopOnError: true })
    expect(stopped.state).toBe('failed')
    expect(stopped.error?.code).toBe(IMPORT_EXPORT_ERROR_CODES.invalidJson)
    // The document before the error is written.
    expect(stopped.result?.inserted).toBe(1)
  })

  it('fails on empty files and truncated BSON, refuses paths not chosen in a dialog', async () => {
    const empty = file('empty.json')
    await writeFile(empty, '  ')
    const job = await importFile(empty, unique('empty'), 'json')
    expect(job.error?.code).toBe(IMPORT_EXPORT_ERROR_CODES.emptyFile)

    const truncated = file('truncated.bson')
    const bytes = BSON.serialize({ a: 1 })
    await writeFile(truncated, Buffer.concat([bytes, bytes.subarray(0, 7)]))
    const broken = await importFile(truncated, unique('trunc'), 'bson')
    expect(broken.state).toBe('failed')
    expect(broken.error?.code).toBe(IMPORT_EXPORT_ERROR_CODES.invalidBson)
    expect(broken.result?.inserted).toBe(1)

    await expect(
      service.startImport(OWNER, {
        connectionId: TEST_CONNECTION_ID,
        database: DB,
        collection: 'x',
        file: { kind: 'path', path: file('never-chosen.json') },
        format: 'json',
        options: importOptions()
      })
    ).rejects.toMatchObject({ code: IMPORT_EXPORT_ERROR_CODES.pathNotAllowed })
    const target = file('never-chosen-out.json')
    await expect(
      service.startExport(OWNER, {
        connectionId: TEST_CONNECTION_ID,
        source: { kind: 'namespaces', namespaces: [{ database: DB, collection: 'x' }] },
        format: 'json',
        options: exportOptions(),
        target: { kind: 'file', path: target }
      })
    ).rejects.toMatchObject({ code: IMPORT_EXPORT_ERROR_CODES.pathNotAllowed })
  })
})

describe('export sources and layouts', () => {
  const a = 'layoutA'
  const b = 'layout/B:x'

  beforeAll(async () => {
    await coll(a).insertMany([
      { n: 1, kind: 'x' },
      { n: 2, kind: 'y' },
      { n: 3, kind: 'x' }
    ])
    await coll(b).insertMany([{ n: 1 }])
  })

  it('exports a query (filter, projection, sort, skip, limit)', async () => {
    const path = file('query.json')
    grants.grant(path, 'write')
    const job = await runExport({
      source: {
        kind: 'namespaces',
        namespaces: [{ database: DB, collection: a }],
        query: {
          filter: '{ kind: "x" }',
          projection: '{ _id: 0 }',
          sort: '{ n: -1 }',
          skip: 0,
          limit: 5
        }
      },
      format: 'ndjson',
      target: { kind: 'file', path }
    })
    expect(job.sourceKind).toBe('query')
    expect(job.progress.totalDocuments).toBe(2)
    expect(await readFile(path, 'utf8')).toBe('{"n":3,"kind":"x"}\n{"n":1,"kind":"x"}\n')
  })

  it('exports an aggregation pipeline and given documents', async () => {
    const path = file('pipeline.csv')
    grants.grant(path, 'write')
    const job = await runExport({
      source: {
        kind: 'aggregation',
        database: DB,
        collection: a,
        stages: [
          { operator: '$group', body: '{ _id: "$kind", count: { $sum: 1 } }' },
          { operator: '$sort', body: '{ _id: 1 }' }
        ]
      },
      format: 'csv',
      target: { kind: 'file', path }
    })
    expect(job.state).toBe('done')
    expect(await readFile(path, 'utf8')).toBe('_id,count\nx,2\ny,1\n')

    const docsPath = file('documents.json')
    grants.grant(docsPath, 'write')
    const docs = await runExport({
      source: {
        kind: 'documents',
        database: DB,
        collection: 'shell',
        documents: toIpc([{ a: new Int32(1) }, 5])
      },
      format: 'json',
      target: { kind: 'file', path: docsPath },
      options: { ejson: 'canonical' }
    })
    expect(docs.result?.documents).toBe(2)
    expect(await readFile(docsPath, 'utf8')).toBe(
      '[\n{"a":{"$numberInt":"1"}},\n{"value":{"$numberInt":"5"}}\n]\n'
    )
  })

  it('refuses $out / $merge pipelines', async () => {
    const path = file('out.json')
    grants.grant(path, 'write')
    await expect(
      service.startExport(OWNER, {
        connectionId: TEST_CONNECTION_ID,
        source: {
          kind: 'aggregation',
          database: DB,
          collection: a,
          stages: [{ operator: '$out', body: '"elsewhere"' }]
        },
        format: 'json',
        options: exportOptions(),
        target: { kind: 'file', path }
      })
    ).rejects.toMatchObject({ code: AGGREGATION_ERROR_CODES.writeNotAllowed })
  })

  it('writes several collections to a folder (mongodump layout) or a zip', async () => {
    const folder = join(dir, 'dump')
    grants.grant(folder, 'folder')
    const namespaces = [
      { database: DB, collection: a },
      { database: DB, collection: b }
    ]
    const job = await runExport({
      source: { kind: 'namespaces', namespaces },
      format: 'bson',
      target: { kind: 'folder', path: folder }
    })
    expect(job.result?.files).toEqual([
      `${DB}/${a}.bson`,
      `${DB}/${a}.metadata.json`,
      `${DB}/layout_B_x.bson`,
      `${DB}/layout_B_x.metadata.json`
    ])
    expect((await readdir(join(folder, DB))).sort()).toEqual(
      [`${a}.bson`, `${a}.metadata.json`, 'layout_B_x.bson', 'layout_B_x.metadata.json'].sort()
    )

    const zipPath = file('dump.zip')
    grants.grant(zipPath, 'write')
    const zipped = await runExport({
      source: { kind: 'namespaces', namespaces },
      format: 'ndjson',
      target: { kind: 'zip', path: zipPath },
      options: { compression: 'gzip' }
    })
    expect(zipped.state).toBe('done')
    const entries = readZip(await readFile(zipPath))
    expect(entries.map((entry) => entry.name)).toEqual([
      `${DB}/${a}.ndjson`,
      `${DB}/layout_B_x.ndjson`
    ])
    // Not gzipped again inside the zip.
    expect(entries[0]?.data.toString('utf8').split('\n')).toHaveLength(4)

    // A single file target cannot hold several collections.
    const single = file('single.json')
    grants.grant(single, 'write')
    await expect(
      service.startExport(OWNER, {
        connectionId: TEST_CONNECTION_ID,
        source: { kind: 'namespaces', namespaces },
        format: 'json',
        options: exportOptions(),
        target: { kind: 'file', path: single }
      })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
  })

  it('previews the first documents in the chosen format', async () => {
    const preview = await service.previewExport(OWNER, {
      connectionId: TEST_CONNECTION_ID,
      source: { kind: 'namespaces', namespaces: [{ database: DB, collection: a }] },
      format: 'csv',
      options: exportOptions({ fields: ['n', 'kind'] })
    })
    expect(preview).toEqual({ text: 'n,kind\n1,x\n2,y\n3,x\n', documents: 3 })
    const bson = await service.previewExport(OWNER, {
      connectionId: TEST_CONNECTION_ID,
      source: { kind: 'namespaces', namespaces: [{ database: DB, collection: a }] },
      format: 'bson',
      options: exportOptions()
    })
    expect(bson.text).toContain('"$numberInt": "1"')
  })
})

describe('zip compression and zip imports', () => {
  it('reads the gzip flag of older clients as a compression', () => {
    const { compression: _compression, ...legacy } = DEFAULT_EXPORT_OPTIONS
    expect(validateExportOptions({ ...legacy, gzip: true }).compression).toBe('gzip')
    expect(validateExportOptions({ ...legacy, gzip: false }).compression).toBe('none')
    expect(() => validateExportOptions(legacy)).toThrow()
  })

  it('imports one file of a zip, chosen or the only one, with BSON indexes', async () => {
    await coll('indexed').insertMany([
      { n: new Int32(1), k: 'a' },
      { n: new Int32(2), k: 'b' }
    ])
    await coll('indexed').createIndex({ k: 1 }, { name: 'k_1' })
    const path = file('indexed.zip')
    grants.grant(path, 'write')
    const { jobId } = await service.startExport(OWNER, {
      connectionId: TEST_CONNECTION_ID,
      source: { kind: 'namespaces', namespaces: [{ database: DB, collection: 'indexed' }] },
      format: 'bson',
      options: { ...DEFAULT_EXPORT_OPTIONS, compression: 'zip' },
      target: { kind: 'file', path }
    })
    await jobs.idle()
    expect(jobs.get(OWNER, jobId)?.result?.files).toEqual(['indexed.bson', 'indexed.metadata.json'])
    grants.grant(path, 'read')

    const preview = await service.previewImport(OWNER, {
      file: { kind: 'path', path },
      format: 'bson',
      options: DEFAULT_IMPORT_OPTIONS
    })
    expect(preview).toMatchObject({ entries: ['indexed.bson'], entry: 'indexed.bson' })
    const started = await service.startImport(OWNER, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      collection: unique('restored'),
      file: { kind: 'path', path },
      format: 'bson',
      options: DEFAULT_IMPORT_OPTIONS
    })
    await jobs.idle()
    const imported = jobs.get(OWNER, started.jobId)
    expect(imported?.result).toMatchObject({ inserted: 2, indexesCreated: 1 })
    expect(imported?.target).toBe('indexed.zip › indexed.bson')
    expect(
      (await coll(imported?.namespaces[0]?.split('.')[1] ?? '').indexes()).map(
        (index) => index.name
      )
    ).toContain('k_1')

    // Two data files: the preview lists them, the import needs one.
    const several = file('several.zip')
    const zip = await ZipWriter.create(several)
    for (const [name, text] of [
      ['a.ndjson', '{"n":1}\n'],
      ['b.csv', 'n,s\n1,x\n2,y\n']
    ] as const) {
      const entry = await zip.openEntry(name)
      await entry.write(Buffer.from(text))
      await entry.close()
    }
    await zip.finish()
    grants.grant(several, 'read')
    const listed = await service.previewImport(OWNER, {
      file: { kind: 'path', path: several },
      format: 'json',
      options: DEFAULT_IMPORT_OPTIONS
    })
    expect(listed).toMatchObject({ entries: ['a.ndjson', 'b.csv'], documents: [] })
    expect(listed.entry).toBeUndefined()
    const request = {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      collection: 'fromzipcsv',
      file: { kind: 'path' as const, path: several },
      format: 'csv' as const,
      options: DEFAULT_IMPORT_OPTIONS
    }
    await expect(service.startImport(OWNER, request)).rejects.toMatchObject({
      code: IMPORT_EXPORT_ERROR_CODES.zipEntryRequired
    })
    const chosen = await service.startImport(OWNER, { ...request, entry: 'b.csv' })
    await jobs.idle()
    expect(jobs.get(OWNER, chosen.jobId)?.result?.inserted).toBe(2)
    expect(await coll('fromzipcsv').countDocuments()).toBe(2)
  })
})

describe('large files stream, with progress and cancel', () => {
  const big = 'big'
  const COUNT = 50_000

  beforeAll(async () => {
    const batch: Document[] = []
    for (let i = 0; i < COUNT; i++) {
      batch.push({ n: new Int32(i), text: `document ${i}`, at: new Date(i * 1000) })
    }
    await coll(big).insertMany(batch)
  })

  it(`exports and imports ${COUNT} documents with progress events`, async () => {
    const started = Date.now()
    const { job, path } = await exportCollection(big, 'ndjson')
    expect(job.result?.documents).toBe(COUNT)
    expect(job.progress.totalDocuments).toBe(COUNT)
    const progress = changes.filter((change) => change.id === job.id && change.state === 'running')
    expect(progress.length).toBeGreaterThan(2)
    const target = unique('bigin')
    const imported = await importFile(path, target, 'ndjson')
    expect(imported.result?.inserted).toBe(COUNT)
    expect(imported.progress.bytes).toBe((await stat(path)).size)
    expect(await coll(target).countDocuments()).toBe(COUNT)
    expect(Date.now() - started).toBeLessThan(45_000)
  })

  it('cancels an export in the middle and removes the partial file', async () => {
    const path = file('cancelled.json')
    grants.grant(path, 'write')
    onChange = (job) => {
      if (job.state === 'running' && job.progress.documents > 2000) void jobs.cancel(OWNER, job.id)
    }
    const job = await runExport({
      source: { kind: 'namespaces', namespaces: [{ database: DB, collection: big }] },
      format: 'json',
      target: { kind: 'file', path }
    })
    expect(job.state).toBe('cancelled')
    expect(job.result?.documents).toBeLessThan(COUNT)
    await expect(stat(path)).rejects.toThrow()
  })

  it('cancels an import in the middle and keeps what was written', async () => {
    const { path } = await exportCollection(big, 'bson', { metadata: false, compression: 'gzip' })
    const target = unique('cancelin')
    onChange = (job) => {
      if (job.kind === 'import' && job.state === 'running' && job.progress.documents > 5000) {
        void jobs.cancel(OWNER, job.id)
      }
    }
    const job = await importFile(path, target, 'bson')
    expect(job.state).toBe('cancelled')
    const inserted = job.result?.inserted ?? 0
    expect(inserted).toBeGreaterThan(0)
    expect(inserted).toBeLessThan(COUNT)
    expect(await coll(target).countDocuments()).toBe(inserted)
  })

  it('reads gzip by content, whatever the name', async () => {
    const { path } = await exportCollection(
      big,
      'ndjson',
      { compression: 'gzip' },
      file('plain-name.ndjson')
    )
    expect(
      gunzipSync(await readFile(path))
        .toString('utf8')
        .split('\n')
    ).toHaveLength(COUNT + 1)
  })
})
