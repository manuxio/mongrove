/**
 * Document readers of the import formats (features/import-export.md, "Import parsing").
 * Each turns a byte stream (already gunzipped) into documents one at a time, reporting
 * documents that cannot be read instead of failing, except when the file cannot be read any
 * further (truncated BSON, broken CSV quoting).
 */
import { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { BSON, EJSON, type Document } from 'bson'
import { parse as parseCsv, type CsvError } from 'csv-parse'
import {
  CSV_DELIMITERS,
  IMPORT_EXPORT_ERROR_CODES,
  type CsvDelimiter,
  type DataFormat,
  type ImportParseOptions,
  type JobDocumentError
} from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'
import { inferCell, isPlainDocument, setPath } from './csv-values'

export type ReadItem =
  | { kind: 'document'; document: Document; index: number; line?: number }
  | { kind: 'error'; error: JobDocumentError }

/** Largest single document text accepted (JSON / NDJSON / CSV line). */
export const MAX_DOCUMENT_TEXT = 64 * 1024 * 1024
/** Largest BSON document accepted: 16 MiB plus the server's headroom. */
export const MAX_BSON_DOCUMENT = 16 * 1024 * 1024 + 16 * 1024

/** Type-preserving BSON read options (Int32 / Double wrappers, BSON regexes). */
export const BSON_READ_OPTIONS = {
  promoteValues: false,
  promoteLongs: false,
  bsonRegExp: true
} as const

export interface ReaderInfo {
  /** CSV: the columns (dotted paths). */
  fields?: string[]
  /** CSV with `auto`: the delimiter found. */
  delimiter?: CsvDelimiter
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Parses one Extended JSON text (canonical mode: explicit and plain numbers keep types). */
function parseDocument(text: string, index: number, line: number | undefined): ReadItem {
  const at = line === undefined ? {} : { line }
  let value: unknown
  try {
    value = EJSON.parse(text, { relaxed: false })
  } catch (error) {
    return {
      kind: 'error',
      error: {
        index,
        ...at,
        code: IMPORT_EXPORT_ERROR_CODES.invalidJson,
        message: messageOf(error)
      }
    }
  }
  if (!isPlainDocument(value)) {
    return {
      kind: 'error',
      error: {
        index,
        ...at,
        code: IMPORT_EXPORT_ERROR_CODES.notADocument,
        message: 'Not a document'
      }
    }
  }
  return { kind: 'document', document: value, index, ...at }
}

async function* textChunks(input: AsyncIterable<Buffer | string>): AsyncGenerator<string> {
  const decoder = new StringDecoder('utf8')
  let first = true
  for await (const chunk of input) {
    let text = typeof chunk === 'string' ? chunk : decoder.write(chunk)
    if (first && text.length > 0) {
      first = false
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
    }
    if (text.length > 0) yield text
  }
  const rest = decoder.end()
  if (rest.length > 0) yield rest
}

/**
 * JSON: an array of documents, or documents one after the other (separated by whitespace
 * or commas). Values are found by scanning brackets and strings, so a document may span
 * any number of chunks and lines.
 */
export async function* readJson(input: AsyncIterable<Buffer | string>): AsyncGenerator<ReadItem> {
  let buffer = ''
  let pos = 0
  let line = 1
  let mode: 'start' | 'array' | 'sequence' | 'done' = 'start'
  let index = 0
  // Scanner state of the value being read.
  let start = -1
  let startLine = 1
  let depth = 0
  let inString = false
  let escaped = false

  const take = (end: number): ReadItem => {
    const text = buffer.slice(start, end)
    index++
    const item = parseDocument(text, index, startLine)
    buffer = buffer.slice(end)
    pos = 0
    start = -1
    return item
  }

  for await (const chunk of textChunks(input)) {
    buffer += chunk
    while (pos < buffer.length) {
      const ch = buffer[pos] as string
      if (start === -1) {
        // Between values.
        if (ch === '\n') line++
        if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === ',') {
          pos++
          continue
        }
        if (mode === 'start') {
          if (ch === '[') {
            mode = 'array'
            pos++
            continue
          }
          mode = 'sequence'
        }
        if (mode === 'array' && ch === ']') {
          mode = 'done'
          pos++
          continue
        }
        if (mode === 'done') {
          index++
          yield {
            kind: 'error',
            error: {
              index,
              line,
              code: IMPORT_EXPORT_ERROR_CODES.invalidJson,
              message: 'Unexpected text after the end of the array'
            }
          }
          return
        }
        start = pos
        startLine = line
        depth = 0
        inString = false
        escaped = false
      }
      // Inside a value.
      if (ch === '\n') line++
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        pos++
        if (depth === 0 && !inString) {
          yield take(pos)
        }
        continue
      }
      if (ch === '"') {
        inString = true
        pos++
        continue
      }
      if (ch === '{' || ch === '[') {
        depth++
        pos++
        continue
      }
      if (ch === '}' || ch === ']') {
        if (depth === 0) {
          // A closing bracket ends a scalar value of the array (`[1]`).
          yield take(pos)
          continue
        }
        depth--
        pos++
        if (depth === 0) yield take(pos)
        continue
      }
      if (depth === 0 && (ch === ',' || ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t')) {
        // End of a scalar (number, true, null…): reported as "not a document".
        yield take(pos)
        continue
      }
      pos++
    }
    if (start === -1) {
      buffer = ''
      pos = 0
    } else if (pos - start > MAX_DOCUMENT_TEXT) {
      index++
      yield {
        kind: 'error',
        error: {
          index,
          line: startLine,
          code: IMPORT_EXPORT_ERROR_CODES.invalidJson,
          message: 'Document too large'
        }
      }
      return
    }
  }
  if (start !== -1) {
    const text = buffer.slice(start).trim()
    if (text !== '') yield take(buffer.length)
  } else if (mode === 'array') {
    index++
    yield {
      kind: 'error',
      error: {
        index,
        line,
        code: IMPORT_EXPORT_ERROR_CODES.invalidJson,
        message: 'The array is not closed'
      }
    }
  }
}

/** NDJSON: one document per non-empty line. */
export async function* readNdjson(input: AsyncIterable<Buffer | string>): AsyncGenerator<ReadItem> {
  let rest = ''
  let line = 0
  let index = 0
  const parseLine = (text: string): ReadItem | null => {
    line++
    const trimmed = text.trim()
    if (trimmed === '') return null
    index++
    return parseDocument(trimmed, index, line)
  }
  for await (const chunk of textChunks(input)) {
    rest += chunk
    let newline = rest.indexOf('\n')
    while (newline !== -1) {
      const item = parseLine(rest.slice(0, newline))
      rest = rest.slice(newline + 1)
      if (item) yield item
      newline = rest.indexOf('\n')
    }
    if (rest.length > MAX_DOCUMENT_TEXT) {
      yield {
        kind: 'error',
        error: {
          index: index + 1,
          line: line + 1,
          code: IMPORT_EXPORT_ERROR_CODES.invalidJson,
          message: 'Line too long'
        }
      }
      return
    }
  }
  const item = parseLine(rest)
  if (item) yield item
}

/** BSON: length-prefixed documents, as written by mongodump. */
export async function* readBson(input: AsyncIterable<Buffer>): AsyncGenerator<ReadItem> {
  let pending: Buffer = Buffer.alloc(0)
  let index = 0
  const invalid = (message: string): IpcRequestError =>
    new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.invalidBson, message)
  for await (const chunk of input) {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk])
    while (pending.length >= 4) {
      const length = pending.readInt32LE(0)
      if (length < 5 || length > MAX_BSON_DOCUMENT) {
        throw invalid(`Invalid document length ${length} at document ${index + 1}`)
      }
      if (pending.length < length) break
      const bytes = pending.subarray(0, length)
      pending = pending.subarray(length)
      index++
      try {
        if (bytes[length - 1] !== 0) throw new Error('Missing document terminator')
        const document = BSON.deserialize(bytes, BSON_READ_OPTIONS)
        yield { kind: 'document', document, index }
      } catch (error) {
        yield {
          kind: 'error',
          error: { index, code: IMPORT_EXPORT_ERROR_CODES.invalidBson, message: messageOf(error) }
        }
      }
    }
  }
  if (pending.length > 0) throw invalid('The file ends in the middle of a document')
}

/** The delimiter of a CSV header line: the candidate found most often outside quotes. */
export function detectDelimiter(firstLine: string): CsvDelimiter {
  const counts = new Map<CsvDelimiter, number>()
  let inQuotes = false
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && (CSV_DELIMITERS as readonly string[]).includes(ch)) {
      counts.set(ch as CsvDelimiter, (counts.get(ch as CsvDelimiter) ?? 0) + 1)
    }
  }
  let best: CsvDelimiter = ','
  let bestCount = 0
  for (const delimiter of CSV_DELIMITERS) {
    const count = counts.get(delimiter) ?? 0
    if (count > bestCount) {
      best = delimiter
      bestCount = count
    }
  }
  return best
}

/** Reads text until the first line break, then gives back a stream of everything. */
async function peekFirstLine(
  input: AsyncIterable<Buffer | string>
): Promise<{ firstLine: string; stream: Readable }> {
  const iterator = textChunks(input)[Symbol.asyncIterator]()
  const head: string[] = []
  let joined = ''
  for (;;) {
    const next = await iterator.next()
    if (next.done) break
    head.push(next.value)
    joined += next.value
    if (joined.includes('\n') || joined.length > MAX_DOCUMENT_TEXT) break
  }
  const newline = joined.indexOf('\n')
  const firstLine = newline === -1 ? joined : joined.slice(0, newline)
  async function* all(): AsyncGenerator<string> {
    yield* head
    for (;;) {
      const next = await iterator.next()
      if (next.done) return
      yield next.value
    }
  }
  return { firstLine, stream: Readable.from(all()) }
}

interface CsvRecord {
  record: string[]
  info: { lines: number }
}

/**
 * CSV (RFC 4180, `csv-parse`): with a header row the columns are its dotted names,
 * otherwise `field1`, `field2`… With `infer`, cells get types (see `inferCell`); empty
 * cells are left out with `ignoreEmpty`, otherwise they are "" (text) or null (infer).
 */
export async function* readCsv(
  input: AsyncIterable<Buffer | string>,
  options: ImportParseOptions,
  info: ReaderInfo = {}
): AsyncGenerator<ReadItem> {
  const { firstLine, stream } = await peekFirstLine(input)
  const delimiter =
    options.delimiter === 'auto' ? detectDelimiter(firstLine.replace(/\r$/, '')) : options.delimiter
  info.delimiter = delimiter
  const parser = stream.pipe(
    parseCsv({
      delimiter,
      bom: true,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: true,
      info: true,
      max_record_size: MAX_DOCUMENT_TEXT
    })
  )
  let fields: string[] | null = null
  let index = 0
  try {
    for await (const raw of parser as AsyncIterable<CsvRecord>) {
      const { record } = raw
      if (fields === null && options.header) {
        fields = record.map((name, i) => (name.trim() === '' ? `field${i + 1}` : name.trim()))
        info.fields = fields
        continue
      }
      if (fields === null) {
        fields = []
        info.fields = fields
      }
      while (fields.length < record.length) fields.push(`field${fields.length + 1}`)
      index++
      const document: Document = {}
      record.forEach((cell, i) => {
        const name = fields?.[i] ?? `field${i + 1}`
        if (cell === '') {
          if (options.ignoreEmpty) return
          setPath(document, name, options.types === 'infer' ? null : '')
          return
        }
        setPath(document, name, options.types === 'infer' ? inferCell(cell) : cell)
      })
      yield { kind: 'document', document, index, line: raw.info.lines }
    }
  } catch (error) {
    const csvError = error as Partial<CsvError> & { lines?: number }
    yield {
      kind: 'error',
      error: {
        index: index + 1,
        ...(typeof csvError.lines === 'number' ? { line: csvError.lines } : {}),
        code: IMPORT_EXPORT_ERROR_CODES.invalidCsv,
        message: messageOf(error)
      }
    }
  } finally {
    parser.destroy()
    stream.destroy()
  }
}

export function readDocuments(
  format: DataFormat,
  input: AsyncIterable<Buffer>,
  options: ImportParseOptions,
  info: ReaderInfo = {}
): AsyncGenerator<ReadItem> {
  switch (format) {
    case 'json':
      return readJson(input)
    case 'ndjson':
      return readNdjson(input)
    case 'csv':
      return readCsv(input, options, info)
    case 'bson':
      return readBson(input)
  }
}
