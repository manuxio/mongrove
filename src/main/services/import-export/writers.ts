/**
 * Document writers of the export formats (features/import-export.md): JSON array, NDJSON,
 * CSV, BSON and Excel (`xlsx-writer.ts`). Each writes to a `ChunkSink`; documents must be read with the type-preserving
 * options (Int32 / Double wrappers, BSON regexes) so that canonical EJSON and BSON are exact.
 */
import { BSON, EJSON, type Document } from 'bson'
import { stringify } from 'csv-stringify/sync'
import type { ExportFormat, ExportOptions } from '@shared/types/import-export'
import { cellText, collectPaths, valueAtPath } from './csv-values'
import type { ChunkSink } from './sinks'
import { XlsxWriter, type XlsxLimits } from './xlsx-writer'

/** What a writer reports at the end (Excel: worksheets and cut cells). */
export interface WriterSummary {
  sheets: number
  truncatedCells: number
}

export interface DocumentWriter {
  write(document: Document): Promise<void>
  /** Writes what is left (closing bracket, buffered CSV rows); does not close the sink. */
  end(): Promise<void>
  summary?(): WriterSummary
}

/** What a writer needs besides the options. */
export interface WriterContext {
  /** Excel: the collection, base of the worksheet names. */
  sheetName?: string
  /** Excel: lowered limits (tests). */
  xlsxLimits?: XlsxLimits
}

/** Documents used to find the CSV columns when no field list is given. */
export const CSV_FIELD_SAMPLE = 100
const CSV_ROWS_PER_CHUNK = 500

function ejsonText(document: Document, options: ExportOptions, indent?: number): string {
  return EJSON.stringify(document, undefined, indent, { relaxed: options.ejson === 'relaxed' })
}

class JsonArrayWriter implements DocumentWriter {
  private count = 0

  constructor(
    private readonly sink: ChunkSink,
    private readonly options: ExportOptions
  ) {}

  async write(document: Document): Promise<void> {
    let text = ejsonText(document, this.options, this.options.pretty ? 2 : undefined)
    if (this.options.pretty) text = text.replace(/\n/g, '\n  ')
    const prefix = this.count === 0 ? (this.options.pretty ? '[\n  ' : '[\n') : ',\n'
    const separator = this.count > 0 && this.options.pretty ? '  ' : ''
    this.count++
    await this.sink.write(Buffer.from(prefix + separator + text, 'utf8'))
  }

  async end(): Promise<void> {
    await this.sink.write(Buffer.from(this.count === 0 ? '[]\n' : '\n]\n', 'utf8'))
  }
}

class NdjsonWriter implements DocumentWriter {
  constructor(
    private readonly sink: ChunkSink,
    private readonly options: ExportOptions
  ) {}

  async write(document: Document): Promise<void> {
    await this.sink.write(Buffer.from(`${ejsonText(document, this.options)}\n`, 'utf8'))
  }

  async end(): Promise<void> {
    // Nothing buffered.
  }
}

class BsonWriter implements DocumentWriter {
  constructor(private readonly sink: ChunkSink) {}

  async write(document: Document): Promise<void> {
    const bytes = BSON.serialize(document)
    await this.sink.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  }

  async end(): Promise<void> {
    // Nothing buffered.
  }
}

/**
 * CSV: without a field list the first `CSV_FIELD_SAMPLE` documents are buffered to find the
 * columns. Rows are stringified (RFC 4180 quoting) in chunks.
 */
class CsvWriter implements DocumentWriter {
  private fields: string[] | null
  private readonly pending: Document[] = []
  private rows: string[][] = []
  private headerWritten = false

  constructor(
    private readonly sink: ChunkSink,
    private readonly options: ExportOptions
  ) {
    this.fields = options.fields.length > 0 ? [...options.fields] : null
  }

  async write(document: Document): Promise<void> {
    if (this.fields === null) {
      this.pending.push(document)
      if (this.pending.length >= CSV_FIELD_SAMPLE) await this.settleFields()
      return
    }
    this.rows.push(this.row(document))
    if (this.rows.length >= CSV_ROWS_PER_CHUNK) await this.flush()
  }

  async end(): Promise<void> {
    if (this.fields === null) await this.settleFields()
    await this.flush(true)
  }

  private async settleFields(): Promise<void> {
    this.fields = collectPaths(this.pending, this.options.flatten)
    const buffered = this.pending.splice(0)
    for (const document of buffered) this.rows.push(this.row(document))
    await this.flush()
  }

  private row(document: Document): string[] {
    return (this.fields ?? []).map((path) =>
      cellText(valueAtPath(document, path), this.options.dates)
    )
  }

  private async flush(final = false): Promise<void> {
    const rows = this.rows
    this.rows = []
    if (!this.headerWritten && this.options.header && (rows.length > 0 || final)) {
      rows.unshift(this.fields ?? [])
    }
    if (rows.length === 0) return
    if (this.options.header) this.headerWritten = true
    const text = stringify(rows, { delimiter: this.options.delimiter, record_delimiter: '\n' })
    await this.sink.write(Buffer.from(text, 'utf8'))
  }
}

export function createWriter(
  format: ExportFormat,
  options: ExportOptions,
  sink: ChunkSink,
  context: WriterContext = {}
): DocumentWriter {
  switch (format) {
    case 'json':
      return new JsonArrayWriter(sink, options)
    case 'ndjson':
      return new NdjsonWriter(sink, options)
    case 'csv':
      return new CsvWriter(sink, options)
    case 'bson':
      return new BsonWriter(sink)
    case 'xlsx':
      return new XlsxWriter(sink, options, context.sheetName ?? 'Sheet', context.xlsxLimits)
  }
}

/** A sink that keeps everything in memory (previews and tests). */
export class MemorySink implements ChunkSink {
  readonly chunks: Buffer[] = []
  bytes = 0

  write(chunk: Buffer): Promise<void> {
    this.chunks.push(chunk)
    this.bytes += chunk.length
    return Promise.resolve()
  }

  close(): Promise<void> {
    return Promise.resolve()
  }

  buffer(): Buffer {
    return Buffer.concat(this.chunks)
  }

  text(): string {
    return this.buffer().toString('utf8')
  }
}
