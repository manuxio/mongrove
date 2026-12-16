/**
 * Runs an import: the file is read as a stream, parsed document by document and written
 * in batches with the chosen mode (features/import-export.md, "Import").
 */
import { createReadStream } from 'node:fs'
import { open, readFile } from 'node:fs/promises'
import { pipeline, Transform, type Readable } from 'node:stream'
import { createGunzip, gunzipSync } from 'node:zlib'
import { BSON, EJSON, type Document } from 'bson'
import {
  MongoBulkWriteError,
  MongoServerError,
  type AnyBulkWriteOperation,
  type Collection,
  type IndexDescription
} from 'mongodb'
import {
  IMPORT_EXPORT_ERROR_CODES,
  MAX_JOB_ERRORS,
  type DataFormat,
  type ImportOptions,
  type ImportParseOptions,
  type JobDocumentError,
  type JobResult
} from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'
import { toQueryError } from '../query/mongo-errors'
import { valueAtPath } from './csv-values'
import { isFileSystemError, yieldToEventLoop } from './export-job'
import { JobFailure, type JobContext } from './job-manager'
import { readDocuments, type ReadItem, type ReaderInfo } from './readers'

export const IMPORT_BATCH_DOCUMENTS = 1000
export const IMPORT_BATCH_BYTES = 8 * 1024 * 1024
const NAMESPACE_NOT_FOUND = 26

export interface ByteCounter {
  bytes: number
}

async function isGzip(path: string): Promise<boolean> {
  const handle = await open(path, 'r')
  try {
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(2), 0, 2, 0)
    return bytesRead === 2 && buffer[0] === 0x1f && buffer[1] === 0x8b
  } finally {
    await handle.close()
  }
}

/** The file as a byte stream (gunzipped when it starts with the gzip magic number). */
export async function openInput(
  path: string,
  counter: ByteCounter,
  signal?: AbortSignal
): Promise<Readable> {
  const gzip = await isGzip(path)
  const raw = createReadStream(path, {
    highWaterMark: 256 * 1024,
    ...(signal ? { signal } : {})
  })
  const count = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      counter.bytes += chunk.length
      callback(null, chunk)
    }
  })
  const ignore = (): void => undefined
  return gzip ? pipeline(raw, count, createGunzip(), ignore) : pipeline(raw, count, ignore)
}

/** Reads a (possibly gzipped) metadata file and returns its index descriptions. */
export async function readIndexMetadata(path: string): Promise<Document[]> {
  let bytes = await readFile(path)
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes)
  const metadata = EJSON.parse(bytes.toString('utf8'), { relaxed: false }) as Document
  const indexes: unknown = metadata['indexes']
  return Array.isArray(indexes) ? (indexes as Document[]) : []
}

export interface ImportJobInput {
  collection: Collection
  path: string
  totalBytes: number
  format: DataFormat
  options: ImportOptions
  /** Index descriptions of the metadata file (BSON with restore indexes). */
  indexes?: () => Promise<Document[]>
}

interface Batch {
  items: Extract<ReadItem, { kind: 'document' }>[]
  bytes: number
}

class ImportState {
  read = 0
  inserted = 0
  upserted = 0
  matched = 0
  modified = 0
  failed = 0
  errors: JobDocumentError[] = []
  errorsTruncated = false
  indexesCreated: number | undefined
  indexErrors: string[] | undefined

  record(error: JobDocumentError): void {
    this.failed++
    if (this.errors.length < MAX_JOB_ERRORS) this.errors.push(error)
    else this.errorsTruncated = true
  }

  result(mode: ImportOptions['mode']): JobResult {
    return {
      documents: this.read,
      inserted: this.inserted,
      ...(mode === 'upsert'
        ? { upserted: this.upserted, matched: this.matched, modified: this.modified }
        : {}),
      failed: this.failed,
      errors: this.errors,
      errorsTruncated: this.errorsTruncated,
      files: [],
      ...(this.indexesCreated !== undefined ? { indexesCreated: this.indexesCreated } : {}),
      ...(this.indexErrors !== undefined ? { indexErrors: this.indexErrors } : {})
    }
  }
}

interface WriteErrorLike {
  index: number
  errmsg?: string
  code?: number
}

function writeErrorsOf(error: MongoBulkWriteError): WriteErrorLike[] {
  const raw = error.writeErrors as unknown
  if (Array.isArray(raw)) return raw as WriteErrorLike[]
  return raw ? [raw as WriteErrorLike] : []
}

function documentError(
  item: Extract<ReadItem, { kind: 'document' }>,
  message: string,
  code?: string
): JobDocumentError {
  return {
    index: item.index,
    ...(item.line !== undefined ? { line: item.line } : {}),
    ...(code ? { code } : {}),
    message
  }
}

function stopFailure(state: ImportState, mode: ImportOptions['mode']): JobFailure {
  const first = state.errors[0]
  return new JobFailure(
    first?.code ?? 'errors:query.server',
    first?.message ?? 'Import stopped',
    state.result(mode)
  )
}

/** Writes one batch with the chosen mode; returns false when the import must stop. */
async function writeBatch(
  collection: Collection,
  batch: Batch,
  options: ImportOptions,
  state: ImportState
): Promise<boolean> {
  const ordered = options.stopOnError
  if (options.mode === 'upsert') {
    const operations: AnyBulkWriteOperation<Document>[] = []
    const items: Batch['items'] = []
    const keys = options.upsertKeys.length > 0 ? options.upsertKeys : ['_id']
    const byIdOnly = keys.length === 1 && keys[0] === '_id'
    for (const item of batch.items) {
      const document = item.document
      if (byIdOnly && document['_id'] === undefined) {
        operations.push({ insertOne: { document } })
        items.push(item)
        continue
      }
      const filter: Document = {}
      let missing = false
      for (const key of keys) {
        const value = valueAtPath(document, key)
        if (value === undefined) missing = true
        else filter[key] = value
      }
      if (missing) {
        state.record(
          documentError(item, 'Missing upsert key field', IMPORT_EXPORT_ERROR_CODES.missingKey)
        )
        if (ordered) return false
        continue
      }
      operations.push({ replaceOne: { filter, replacement: document, upsert: true } })
      items.push(item)
    }
    if (operations.length === 0) return true
    try {
      const result = await collection.bulkWrite(operations, { ordered })
      state.inserted += result.insertedCount
      state.upserted += result.upsertedCount
      state.matched += result.matchedCount
      state.modified += result.modifiedCount
      return true
    } catch (error) {
      if (!(error instanceof MongoBulkWriteError)) throw error
      const partial = error.result
      state.inserted += partial.insertedCount
      state.upserted += partial.upsertedCount
      state.matched += partial.matchedCount
      state.modified += partial.modifiedCount
      for (const writeError of writeErrorsOf(error)) {
        const item = items[writeError.index]
        if (item) state.record(documentError(item, writeError.errmsg ?? error.message))
      }
      return !ordered
    }
  }
  const documents = batch.items.map((item) => item.document)
  try {
    const result = await collection.insertMany(documents, { ordered })
    state.inserted += result.insertedCount
    return true
  } catch (error) {
    if (!(error instanceof MongoBulkWriteError)) throw error
    state.inserted += error.result.insertedCount
    for (const writeError of writeErrorsOf(error)) {
      const item = batch.items[writeError.index]
      if (item) state.record(documentError(item, writeError.errmsg ?? error.message))
    }
    return !ordered
  }
}

async function restoreIndexes(
  collection: Collection,
  indexes: Document[],
  state: ImportState
): Promise<void> {
  state.indexesCreated = 0
  state.indexErrors = []
  for (const index of indexes) {
    const {
      v: _v,
      ns: _ns,
      key,
      name,
      ...rest
    } = index as Document & {
      key?: Document
      name?: string
    }
    if (!key || name === '_id_') continue
    try {
      await collection.createIndexes([
        { ...(rest as Partial<IndexDescription>), key, ...(name ? { name } : {}) }
      ])
      state.indexesCreated++
    } catch (error) {
      const message =
        error instanceof MongoServerError ? (error.errmsg ?? error.message) : String(error)
      state.indexErrors.push(`${name ?? JSON.stringify(key)}: ${message}`)
    }
  }
}

/** The import job body; throws `JobFailure` when it stops early. */
export async function runImport(input: ImportJobInput, context: JobContext): Promise<JobResult> {
  const { collection, options } = input
  const state = new ImportState()
  const counter: ByteCounter = { bytes: 0 }
  let stream: Readable | undefined
  let dropped = options.mode !== 'dropInsert'
  let batch: Batch = { items: [], bytes: 0 }

  const flush = async (): Promise<boolean> => {
    if (batch.items.length === 0) return true
    const current = batch
    batch = { items: [], bytes: 0 }
    if (!dropped) {
      // Only now: the file has documents that could be read.
      await collection.drop().catch((error: unknown) => {
        if (!(error instanceof MongoServerError && error.code === NAMESPACE_NOT_FOUND)) throw error
      })
      dropped = true
    }
    return writeBatch(collection, current, options, state)
  }

  try {
    stream = await openInput(input.path, counter, context.signal)
    const parse: ImportParseOptions = options
    const info: ReaderInfo = {}
    // A file that cannot be read further (truncated BSON, broken CSV) still gets the
    // documents read before the problem written.
    let readFailure: Error | null = null
    try {
      for await (const item of readDocuments(input.format, stream, parse, info)) {
        context.throwIfCancelled()
        state.read++
        if (item.kind === 'error') {
          state.record(item.error)
          if (options.stopOnError) {
            await flush()
            throw stopFailure(state, options.mode)
          }
        } else {
          batch.items.push(item)
          batch.bytes += BSON.calculateObjectSize(item.document)
          if (batch.items.length >= IMPORT_BATCH_DOCUMENTS || batch.bytes >= IMPORT_BATCH_BYTES) {
            if (!(await flush())) throw stopFailure(state, options.mode)
            await yieldToEventLoop()
          }
        }
        context.progress({ documents: state.read, bytes: counter.bytes })
      }
    } catch (error) {
      if (context.signal.aborted || error instanceof JobFailure) throw error
      readFailure = error instanceof Error ? error : new Error('Read failed', { cause: error })
    }
    if (!(await flush())) throw stopFailure(state, options.mode)
    context.progress({ documents: state.read, bytes: counter.bytes })
    if (readFailure !== null) throw readFailure
    if (state.read === 0) {
      throw new JobFailure(
        IMPORT_EXPORT_ERROR_CODES.emptyFile,
        'The file has no documents',
        state.result(options.mode)
      )
    }
    if (input.indexes) {
      const indexes = await input.indexes().catch(() => null)
      if (indexes) await restoreIndexes(collection, indexes, state)
      else state.indexErrors = [IMPORT_EXPORT_ERROR_CODES.fileUnreadable]
    }
    return state.result(options.mode)
  } catch (error) {
    if (context.signal.aborted) {
      throw new JobFailure(
        IMPORT_EXPORT_ERROR_CODES.cancelled,
        'Job cancelled',
        state.result(options.mode)
      )
    }
    if (error instanceof JobFailure) throw error
    const safe = toQueryError(error)
    if (safe instanceof IpcRequestError) {
      throw new JobFailure(safe.code, safe.message, state.result(options.mode))
    }
    if (isFileSystemError(error)) {
      throw new JobFailure(
        IMPORT_EXPORT_ERROR_CODES.fileUnreadable,
        error.message,
        state.result(options.mode)
      )
    }
    throw error
  } finally {
    stream?.destroy()
  }
}
