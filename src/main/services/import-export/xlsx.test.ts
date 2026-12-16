/** Excel export: cell values, workbook structure, sheet split, cell limit, cancel. */
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Decimal128, Double, Int32, Long, ObjectId, UUID, type Document } from 'bson'
import type { Collection } from 'mongodb'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_EXPORT_OPTIONS,
  IMPORT_EXPORT_ERROR_CODES,
  type ExportOptions,
  type ExportRequest,
  type JobInfo
} from '@shared/types/import-export'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { cellText } from './csv-values'
import { DesktopFilePorts } from './file-ports'
import { ImportExportService } from './import-export-service'
import { JobManager } from './job-manager'
import { PathGrants } from './path-grants'
import {
  allTypesDocument,
  findAll,
  parseXml,
  sheetCells,
  unzipAll,
  type SheetCell,
  type XmlNode
} from './test-support'
import { MemorySink } from './writers'
import {
  columnName,
  dateSerial,
  decimalFitsExcel,
  excelCell,
  sheetName,
  truncateCellText,
  xmlText
} from './xlsx-values'
import { XlsxWriter } from './xlsx-writer'

describe('Excel values', () => {
  it('maps numbers, booleans and dates to Excel values, the rest to CSV text', () => {
    expect(excelCell(new Int32(7))).toEqual({ type: 'number', value: 7 })
    expect(excelCell(new Double(2.5))).toEqual({ type: 'number', value: 2.5 })
    expect(excelCell(new Double(Number.NaN))).toEqual({ type: 'text', value: 'NaN' })
    expect(excelCell(new Double(-Infinity))).toEqual({ type: 'text', value: '-Infinity' })
    expect(excelCell(Long.fromString('123456789012345'))).toEqual({
      type: 'number',
      value: 123456789012345
    })
    // 16 digits: more than Excel keeps → text, never rounded.
    expect(excelCell(Long.fromString('9007199254740993'))).toEqual({
      type: 'text',
      value: '9007199254740993'
    })
    expect(excelCell(Decimal128.fromString('12345.6789'))).toEqual({
      type: 'number',
      value: 12345.6789
    })
    expect(excelCell(Decimal128.fromString('0.1234567890123456789'))).toEqual({
      type: 'text',
      value: '0.1234567890123456789'
    })
    expect(excelCell(Decimal128.fromString('NaN'))).toEqual({ type: 'text', value: 'NaN' })
    expect(excelCell(true)).toEqual({ type: 'boolean', value: true })
    expect(excelCell(null)).toBeNull()
    expect(excelCell(undefined)).toBeNull()
    expect(excelCell('x')).toEqual({ type: 'text', value: 'x' })
    const date = new Date('2024-05-06T07:08:09.123Z')
    expect(excelCell(date)).toEqual({ type: 'date', value: dateSerial(date) })
    // Before 1900-03-01 Excel's serials are off (fictitious 1900-02-29): ISO text.
    expect(excelCell(new Date('1899-01-01T00:00:00Z'))).toEqual({
      type: 'text',
      value: '1899-01-01T00:00:00.000Z'
    })
    const id = new ObjectId()
    expect(excelCell(id)).toEqual({ type: 'text', value: id.toHexString() })
    const uuid = new UUID('0f8fad5b-d9cb-469f-a165-70867728950e')
    expect(excelCell(uuid)).toEqual({ type: 'text', value: cellText(uuid, 'iso') })
    expect(excelCell([1, 'a'])).toEqual({ type: 'text', value: '[1,"a"]' })
  })

  it('computes serials, digits, names and escapes', () => {
    expect(dateSerial(new Date('1970-01-01T00:00:00Z'))).toBe(25569)
    expect(dateSerial(new Date('1900-03-01T00:00:00Z'))).toBe(61)
    expect(dateSerial(new Date('2024-01-01T12:00:00Z'))).toBe(45292.5)
    expect(dateSerial(new Date('1900-02-28T00:00:00Z'))).toBeNull()
    expect(decimalFitsExcel('123456789012345')).toBe(true)
    expect(decimalFitsExcel('1234567890123456')).toBe(false)
    expect(decimalFitsExcel('1.50000000000000000000')).toBe(true)
    expect(decimalFitsExcel('0E-6176')).toBe(true)
    expect(decimalFitsExcel('1E+400')).toBe(false)
    expect(decimalFitsExcel('1E-400')).toBe(false)
    expect(columnName(0)).toBe('A')
    expect(columnName(25)).toBe('Z')
    expect(columnName(26)).toBe('AA')
    expect(columnName(16_383)).toBe('XFD')
    expect(sheetName('orders', 1)).toBe('orders')
    expect(sheetName('a[b]:c*d?e/f\\g', 1)).toBe('a_b__c_d_e_f_g')
    expect(sheetName("'quoted'", 1)).toBe('quoted')
    expect(sheetName('x'.repeat(40), 1)).toHaveLength(31)
    expect(sheetName('x'.repeat(40), 12)).toBe(`${'x'.repeat(26)} (12)`)
    expect(sheetName('History', 1)).toBe('History_')
    expect(xmlText('a<b>&"c"')).toBe('a&lt;b&gt;&amp;&quot;c&quot;')
    expect(xmlText('tab\there\u0001_x0041_')).toBe('tab\there_x0001__x005F_x0041_')
    expect(xmlText('pair 😀 lone \ud800!')).toBe('pair 😀 lone _xD800_!')
    const cut = truncateCellText('ab😀cd', 4)
    expect(cut).toEqual({ text: 'ab…', truncated: true })
    expect(truncateCellText('abc', 4)).toEqual({ text: 'abc', truncated: false })
  })
})

interface Workbook {
  files: Map<string, Buffer>
  sheets: { name: string; xml: XmlNode; cells: Map<string, SheetCell> }[]
  workbook: XmlNode
  styles: XmlNode
}

/** Reads an .xlsx with yauzl and the strict XML parser (every part must be well formed). */
async function readWorkbook(path: string): Promise<Workbook> {
  const files = await unzipAll(path)
  const part = (name: string): XmlNode => {
    const bytes = files.get(name)
    if (!bytes) throw new Error(`Missing ${name}`)
    return parseXml(bytes.toString('utf8'))
  }
  part('[Content_Types].xml')
  part('_rels/.rels')
  const workbook = part('xl/workbook.xml')
  const rels = findAll(part('xl/_rels/workbook.xml.rels'), 'Relationship')
  const sheets = findAll(workbook, 'sheet').map((sheet) => {
    const rel = rels.find((r) => r.attributes['Id'] === sheet.attributes['r:id'])
    const xml = part(`xl/${rel?.attributes['Target'] ?? ''}`)
    return { name: sheet.attributes['name'] ?? '', xml, cells: sheetCells(xml) }
  })
  return { files, sheets, workbook, styles: part('xl/styles.xml') }
}

async function writeWorkbook(
  documents: Document[],
  options: Partial<ExportOptions> = {},
  limits?: ConstructorParameters<typeof XlsxWriter>[3]
): Promise<{ book: Workbook; writer: XlsxWriter }> {
  const sink = new MemorySink()
  const writer = new XlsxWriter(sink, { ...DEFAULT_EXPORT_OPTIONS, ...options }, 'data', limits)
  for (const document of documents) await writer.write(document)
  await writer.end()
  const path = join(tmpdir(), `mongrove-xlsx-${new ObjectId().toHexString()}.xlsx`)
  await writeFile(path, sink.buffer())
  try {
    return { book: await readWorkbook(path), writer }
  } finally {
    await rm(path, { force: true })
  }
}

describe('Excel writer', () => {
  it('writes a header (bold, frozen, filtered), typed cells and column widths', async () => {
    const { book, writer } = await writeWorkbook([
      { name: 'Ann & <co>', n: new Int32(1), ok: true, at: new Date('2024-01-01T12:00:00Z') },
      { name: 'Bob', n: new Double(2.5), extra: { deep: 'x'.repeat(200) } }
    ])
    expect(writer.summary()).toEqual({ sheets: 1, truncatedCells: 0 })
    const [sheet] = book.sheets
    expect(sheet?.name).toBe('data')
    const cells = sheet?.cells as Map<string, SheetCell>
    expect(['A1', 'B1', 'C1', 'D1', 'E1'].map((ref) => cells.get(ref)?.value)).toEqual([
      'name',
      'n',
      'ok',
      'at',
      'extra.deep'
    ])
    expect(cells.get('A1')?.style).toBe('1')
    expect(cells.get('A2')).toMatchObject({ type: 'inlineStr', value: 'Ann & <co>' })
    expect(cells.get('B2')).toMatchObject({ type: 'n', value: '1' })
    expect(cells.get('B3')).toMatchObject({ type: 'n', value: '2.5' })
    expect(cells.get('C2')).toMatchObject({ type: 'b', value: '1' })
    expect(cells.get('D2')).toMatchObject({ type: 'n', value: '45292.5', style: '2' })
    expect(cells.has('C3')).toBe(false)
    const pane = findAll(sheet?.xml as XmlNode, 'pane')[0]
    expect(pane?.attributes).toMatchObject({ ySplit: '1', state: 'frozen', topLeftCell: 'A2' })
    expect(findAll(sheet?.xml as XmlNode, 'autoFilter')[0]?.attributes['ref']).toBe('A1:E3')
    const widths = findAll(sheet?.xml as XmlNode, 'col').map((col) =>
      Number(col.attributes['width'])
    )
    expect(widths[0]).toBeGreaterThanOrEqual(12)
    expect(widths[4]).toBe(60)
    expect(findAll(book.styles, 'numFmt')[0]?.attributes['formatCode']).toContain('yyyy')
    expect(findAll(book.styles, 'b')).toHaveLength(1)
  })

  it('continues on new sheets when a sheet is full, and cuts long cells', async () => {
    const documents = Array.from({ length: 7 }, (_, i) => ({
      i: new Int32(i),
      text: i === 6 ? 'y'.repeat(50) : 'short'
    }))
    const { book, writer } = await writeWorkbook(
      documents,
      {},
      {
        rows: 3,
        columns: 10,
        cellChars: 20
      }
    )
    expect(writer.summary()).toEqual({ sheets: 4, truncatedCells: 1 })
    expect(book.sheets.map((sheet) => sheet.name)).toEqual([
      'data',
      'data (2)',
      'data (3)',
      'data (4)'
    ])
    // Every sheet repeats the header and holds at most 3 rows.
    for (const sheet of book.sheets) {
      expect(sheet.cells.get('A1')?.value).toBe('i')
      expect(findAll(sheet.xml, 'row').length).toBeLessThanOrEqual(3)
    }
    expect(book.sheets[3]?.cells.get('B2')?.value).toBe(`${'y'.repeat(19)}…`)
    expect(book.sheets[1]?.cells.get('A2')?.value).toBe('2')
    const names = findAll(book.workbook, 'definedName')
    expect(names.map((name) => name.text)).toContain("'data (2)'!$A$1:$B$3")
  })

  it('fails with too many columns; writes an empty workbook without documents', async () => {
    await expect(
      writeWorkbook([{ a: 1, b: 2, c: 3 }], {}, { rows: 10, columns: 2, cellChars: 10 })
    ).rejects.toMatchObject({ code: IMPORT_EXPORT_ERROR_CODES.tooManyColumns })
    const { book } = await writeWorkbook([])
    expect(book.sheets).toHaveLength(1)
    expect(book.sheets[0]?.cells.size).toBe(0)
  })

  it('stays a valid zip with ZIP64 records', async () => {
    const sink = new MemorySink()
    const writer = new XlsxWriter(sink, DEFAULT_EXPORT_OPTIONS, 'big', {
      rows: 100,
      columns: 10,
      cellChars: 100,
      zip: { size: 200, entries: 3 }
    })
    for (let i = 0; i < 250; i++) await writer.write({ i: new Int32(i), t: `row ${i}` })
    await writer.end()
    const path = join(tmpdir(), `mongrove-xlsx64-${new ObjectId().toHexString()}.xlsx`)
    await writeFile(path, sink.buffer())
    try {
      const book = await readWorkbook(path)
      expect(book.sheets).toHaveLength(3)
      expect(book.sheets[2]?.cells.get('B53')?.value).toBe('row 249')
    } finally {
      await rm(path, { force: true })
    }
  })
})

describe('Excel export jobs', () => {
  const DB = 'xlsxdb'
  const OWNER = 'local'
  let env: TestServer
  let dir: string
  let grants: PathGrants
  let jobs: JobManager
  let service: ImportExportService
  let small: ImportExportService
  let onChange: ((job: JobInfo) => void) | null = null
  const coll = (name: string): Collection<Document> => env.client.db(DB).collection(name)

  beforeAll(async () => {
    env = await startTestServer()
    dir = await mkdtemp(join(tmpdir(), 'mongrove-xlsx-'))
    grants = new PathGrants()
    jobs = new JobManager({
      throttleMs: 0,
      events: { changed: (_owner, job) => onChange?.(job), removed: () => undefined }
    })
    const base = {
      jobs,
      files: new DesktopFilePorts(grants),
      providerFor: () => env.provider,
      typedConfirmationRequired: () => false
    }
    service = new ImportExportService(base)
    small = new ImportExportService({
      ...base,
      xlsxLimits: { rows: 1000, columns: 100, cellChars: 50 }
    })
    await coll('mixed').insertMany([allTypesDocument(1), allTypesDocument(2)])
    await coll('long').insertOne({ n: new Int32(1), text: 'z'.repeat(80) })
    const many: Document[] = []
    for (let i = 0; i < 30_000; i++) many.push({ n: new Int32(i), text: `document ${i}` })
    await coll('many').insertMany(many)
  })

  afterAll(async () => {
    await jobs.closeAll()
    await env.stop()
    await rm(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    onChange = null
  })

  async function exportTo(
    collection: string,
    options: Partial<ExportOptions> = {},
    using = service,
    name = `${collection}-${new ObjectId().toHexString()}.xlsx`
  ): Promise<{ job: JobInfo; path: string }> {
    const path = join(dir, name)
    grants.grant(path, 'write')
    const request: ExportRequest = {
      connectionId: TEST_CONNECTION_ID,
      source: { kind: 'namespaces', namespaces: [{ database: DB, collection }] },
      format: 'xlsx',
      options: { ...DEFAULT_EXPORT_OPTIONS, ...options },
      target: { kind: 'file', path }
    }
    const { jobId } = await using.startExport(OWNER, request)
    await jobs.idle()
    return { job: jobs.get(OWNER, jobId) as JobInfo, path }
  }

  it('exports every BSON type with Excel types', async () => {
    const { job, path } = await exportTo('mixed')
    expect(job.state, JSON.stringify(job.error)).toBe('done')
    expect(job.result).toMatchObject({ documents: 2, sheets: 1, truncatedCells: 0 })
    expect(job.result?.files).toEqual(['mixed.xlsx'])
    const book = await readWorkbook(path)
    const [sheet] = book.sheets
    expect(sheet?.name).toBe('mixed')
    const cells = sheet?.cells as Map<string, SheetCell>
    const header = new Map<string, string>()
    for (const [ref, cell] of cells)
      if (/^[A-Z]+1$/.test(ref)) header.set(cell.value, ref.slice(0, -1))
    const at = (field: string): SheetCell | undefined => cells.get(`${header.get(field) ?? '?'}2`)
    expect(at('n')).toMatchObject({ type: 'n', value: '1' })
    expect(at('int')).toMatchObject({ type: 'n', value: '-42' })
    expect(at('long')).toMatchObject({ type: 'inlineStr', value: '9007199254740993' })
    expect(at('fraction')).toMatchObject({ type: 'n', value: '3.25' })
    expect(at('decimal')).toMatchObject({ type: 'n', value: '12345.6789' })
    expect(at('date')).toMatchObject({ type: 'n', style: '2' })
    expect(Number(at('date')?.value)).toBeCloseTo(45418.297327, 5)
    expect(at('yes')).toMatchObject({ type: 'b', value: '1' })
    expect(at('nothing')).toBeUndefined()
    expect(at('uuid')).toMatchObject({ value: '0f8fad5b-d9cb-469f-a165-70867728950e' })
    expect(at('regex')).toMatchObject({ value: '/^ab"c/i' })
    expect(at('text')).toMatchObject({ value: 'héllo "quoted", new\nline; semi' })
    expect(at('nested.a.b')).toMatchObject({ type: 'n', value: '1' })
    expect(at('array')?.type).toBe('inlineStr')
    expect(at('_id')?.value).toMatch(/^[0-9a-f]{24}$/)
  })

  it('splits sheets, counts cut cells and zips the workbook when asked', async () => {
    const split = await exportTo('many', {}, small)
    expect(split.job.result).toMatchObject({ documents: 30_000, sheets: 31, truncatedCells: 0 })
    const cut = await exportTo('long', {}, small)
    expect(cut.job.result).toMatchObject({ sheets: 1, truncatedCells: 1 })
    expect((await readWorkbook(cut.path)).sheets[0]?.cells.get('C2')?.value).toHaveLength(50)

    const zipped = await exportTo('mixed', { compression: 'zip' }, service, 'mixed.zip')
    expect(zipped.job.result?.files).toEqual(['mixed.xlsx'])
    const outer = await unzipAll(zipped.path)
    expect([...outer.keys()]).toEqual(['mixed.xlsx'])
    const inner = join(dir, 'inner.xlsx')
    await writeFile(inner, outer.get('mixed.xlsx') as Buffer)
    expect((await readWorkbook(inner)).sheets).toHaveLength(1)
  })

  it('refuses gzip', async () => {
    const path = join(dir, 'gz.xlsx')
    grants.grant(path, 'write')
    await expect(
      service.startExport(OWNER, {
        connectionId: TEST_CONNECTION_ID,
        source: { kind: 'namespaces', namespaces: [{ database: DB, collection: 'mixed' }] },
        format: 'xlsx',
        options: { ...DEFAULT_EXPORT_OPTIONS, compression: 'gzip' },
        target: { kind: 'file', path }
      })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
  })

  it('previews the cells as text', async () => {
    const preview = await service.previewExport(OWNER, {
      connectionId: TEST_CONNECTION_ID,
      source: { kind: 'namespaces', namespaces: [{ database: DB, collection: 'many' }] },
      format: 'xlsx',
      options: { ...DEFAULT_EXPORT_OPTIONS, fields: ['n', 'text'] }
    })
    expect(preview).toEqual({
      text: 'n\ttext\n0\tdocument 0\n1\tdocument 1\n2\tdocument 2\n',
      documents: 3
    })
  })

  it('cancels in the middle and removes the partial workbook', async () => {
    onChange = (job) => {
      if (job.state === 'running' && job.progress.documents > 3000) void jobs.cancel(OWNER, job.id)
    }
    const { job, path } = await exportTo('many')
    expect(job.state).toBe('cancelled')
    expect(job.result?.documents).toBeLessThan(30_000)
    await expect(stat(path)).rejects.toThrow()
  })
})
