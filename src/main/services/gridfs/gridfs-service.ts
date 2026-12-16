import { Readable, Transform, type TransformCallback } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  GridFSBucket,
  type Collection,
  type Document,
  type GridFSBucketWriteStream,
  type ReadPreferenceMode
} from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import { parseShellField } from '@shared/query/parse-shell'
import {
  GRIDFS_ERROR_CODES,
  GRIDFS_TEXT_PREVIEW_BYTES,
  type BucketRef,
  type GridFsCountRequest,
  type GridFsCountResponse,
  type GridFsDeleteRequest,
  type GridFsDeleteResponse,
  type GridFsFileRequest,
  type GridFsFilter,
  type GridFsListRequest,
  type GridFsListResponse,
  type GridFsRenameRequest,
  type GridFsSort,
  type GridFsStats,
  type GridFsTextPreview
} from '@shared/types/gridfs'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { toQueryError } from '../query/mongo-errors'

/** Read options that keep every BSON type of the file documents sent to the renderer. */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

/** Time limit of the bucket statistics (`$group` over `<bucket>.files`). */
const STATS_MAX_TIME_MS = 10_000

const DAY_MS = 24 * 60 * 60 * 1000

export interface GridFsServiceOptions {
  /** Default query timeout from Settings (ms, 0 = none), when the connection sets none. */
  defaultMaxTimeMS?: () => number
  /**
   * Whether the connection asks for typed confirmation before destructive operations.
   * Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

/** What the service knows about a stored file (driver-promoted values). */
export interface StoredFile {
  id: unknown
  filename: string
  length: number
  document: Document
}

export interface UploadOptions {
  /** Stored as `metadata.contentType` when known. */
  contentType?: string | null
  /** Aborting deletes the chunks already written. */
  signal?: AbortSignal
  /** Refuses (and aborts) the upload past this many bytes. */
  maxBytes?: number
  /** Bytes written so far, called as data flows. */
  onProgress?: (bytes: number) => void
}

export interface UploadResult {
  id: unknown
  bytes: number
}

/** Escapes a text for use as a literal inside a regular expression. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')
}

function shellFilter(text: string): Document {
  if (text.trim() === '') return {}
  const result = parseShellField(text, 'filter')
  if (!result.ok) {
    const at = result.error.position
      ? ` at ${result.error.position.line}:${result.error.position.column}`
      : ''
    throw new IpcRequestError(result.error.code, `Invalid filter${at}`)
  }
  return result.value as Document
}

/**
 * The `find` filter of a search on `<bucket>.files`: filename (contains, case-insensitive,
 * or a regular expression as typed), the user's condition in shell syntax and the upload
 * date, combined with `$and`.
 */
export function buildFilter(filter: GridFsFilter, now: Date = new Date()): Document {
  const parts: Document[] = []
  if (filter.filename !== '') {
    parts.push(
      filter.filenameMode === 'regex'
        ? { filename: { $regex: filter.filename } }
        : { filename: { $regex: escapeRegex(filter.filename), $options: 'i' } }
    )
  }
  const query = shellFilter(filter.query)
  if (Object.keys(query).length > 0) parts.push(query)
  if (filter.uploadedWithinDays !== null) {
    parts.push({
      uploadDate: { $gte: new Date(now.getTime() - filter.uploadedWithinDays * DAY_MS) }
    })
  }
  if (parts.length === 0) return {}
  return parts.length === 1 ? (parts[0] as Document) : { $and: parts }
}

/** Sort of the list: the chosen field, then `_id` in the same direction (stable pages). */
export function buildSort(sort: GridFsSort): Document {
  if (sort.field === 'contentType') {
    return {
      contentType: sort.direction,
      'metadata.contentType': sort.direction,
      _id: sort.direction
    }
  }
  return { [sort.field]: sort.direction, _id: sort.direction }
}

/** Decodes a file id from canonical EJSON. */
export function decodeFileId(payload: EjsonPayload): unknown {
  try {
    return fromIpc(payload)
  } catch {
    throw invalidRequest('fileId is not valid canonical Extended JSON')
  }
}

/** Counts the bytes flowing through, and refuses more than `maxBytes`. */
class ByteCounter extends Transform {
  bytes = 0

  constructor(
    private readonly maxBytes: number,
    private readonly onProgress?: (bytes: number) => void
  ) {
    super()
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    this.bytes += chunk.length
    if (this.bytes > this.maxBytes) {
      callback(new IpcRequestError(GRIDFS_ERROR_CODES.tooLarge, 'The file is too large'))
      return
    }
    this.onProgress?.(this.bytes)
    callback(null, chunk)
  }
}

/**
 * GridFS buckets (features/gridfs.md, PROJECT.md §9): list, count and statistics of the files
 * of `<bucket>.files`; text previews, byte ranges for media streaming, uploads, deletes and
 * renames through `GridFSBucket`. File documents and ids cross IPC as canonical EJSON.
 * Confirmations happen in the UI; this service also enforces the typed confirmation of
 * delete when the connection asks for it.
 */
export class GridFsService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: GridFsServiceOptions = {}
  ) {}

  /** One page of file documents (one extra tells whether a next page exists). */
  async list(request: GridFsListRequest): Promise<GridFsListResponse> {
    const filter = buildFilter(request.filter)
    const skip = request.page * request.pageSize
    const files = this.files(request)
    const cursor = files.find(filter, {
      ...this.readOptions(request.connectionId),
      ...PRESERVE_TYPES,
      sort: buildSort(request.sort),
      skip,
      limit: request.pageSize + 1
    })
    try {
      const documents = await cursor.toArray()
      const hasMore = documents.length > request.pageSize
      if (hasMore) documents.length = request.pageSize
      return { files: toIpc(documents), firstIndex: skip, hasMore }
    } catch (error) {
      throw toQueryError(error)
    } finally {
      await cursor.close().catch(() => undefined)
    }
  }

  async count(request: GridFsCountRequest): Promise<GridFsCountResponse> {
    const filter = buildFilter(request.filter)
    try {
      const count = await this.files(request).countDocuments(
        filter,
        this.readOptions(request.connectionId)
      )
      return { count }
    } catch (error) {
      throw toQueryError(error)
    }
  }

  /** Number of files and total size; null when the aggregation fails or times out. */
  async stats(ref: BucketRef): Promise<GridFsStats | null> {
    const files = this.files(ref)
    try {
      const [result] = await files
        .aggregate<{ files?: unknown; bytes?: unknown }>(
          [{ $group: { _id: null, files: { $sum: 1 }, bytes: { $sum: '$length' } } }],
          {
            maxTimeMS: STATS_MAX_TIME_MS,
            readPreference: this.provider.getConfig(ref.connectionId).readPreference
          }
        )
        .toArray()
      if (!result) return { files: 0, totalBytes: 0 }
      return { files: bsonToNumber(result.files) ?? 0, totalBytes: bsonToNumber(result.bytes) ?? 0 }
    } catch (error) {
      if (error instanceof IpcRequestError) throw error
      return null
    }
  }

  /** The file, or an `errors:gridfs.fileNotFound` error. */
  async requireFile(ref: BucketRef, id: unknown): Promise<StoredFile> {
    let document: Document | null
    try {
      document = await this.files(ref).findOne(
        // Any BSON type can be a GridFS file id, not only ObjectId.
        { _id: id } as Document,
        { readPreference: this.provider.getConfig(ref.connectionId).readPreference }
      )
    } catch (error) {
      throw toQueryError(error)
    }
    if (!document) {
      throw new IpcRequestError(GRIDFS_ERROR_CODES.fileNotFound, 'The file does not exist')
    }
    return {
      id,
      filename: typeof document.filename === 'string' ? document.filename : '',
      length: Math.max(0, bsonToNumber(document.length) ?? 0),
      document
    }
  }

  /** The first bytes of a file as UTF-8 text (at most `GRIDFS_TEXT_PREVIEW_BYTES`). */
  async previewText(request: GridFsFileRequest): Promise<GridFsTextPreview> {
    const file = await this.requireFile(request, decodeFileId(request.fileId))
    const end = Math.min(file.length, GRIDFS_TEXT_PREVIEW_BYTES)
    const chunks: Buffer[] = []
    try {
      for await (const chunk of this.openRange(request, file, 0, end)) {
        chunks.push(chunk as Buffer)
      }
    } catch (error) {
      throw toQueryError(error)
    }
    const bytes = Buffer.concat(chunks)
    const truncated = file.length > end
    if (bytes.includes(0)) return { text: '', truncated, binary: true }
    return { text: new TextDecoder('utf-8').decode(bytes), truncated, binary: false }
  }

  /**
   * A stream of the bytes `start` (inclusive) to `end` (exclusive) of a file. Callers
   * validate the range against `file.length`.
   */
  openRange(ref: BucketRef, file: StoredFile, start: number, end: number): Readable {
    if (end <= start) return Readable.from([])
    const bucket = this.bucket(ref)
    // The driver treats `end: 0` as "to the end"; `end > start >= 0` here.
    return bucket.openDownloadStream(file.id as never, { start, end })
  }

  /** Streams `source` into a new file of the bucket. Aborting removes the written chunks. */
  async upload(
    ref: BucketRef,
    filename: string,
    source: Readable,
    options: UploadOptions = {}
  ): Promise<UploadResult> {
    if (filename === '') {
      throw new IpcRequestError(GRIDFS_ERROR_CODES.filenameRequired, 'A file name is required')
    }
    const bucket = this.bucket(ref)
    const contentType = options.contentType ?? null
    const target: GridFSBucketWriteStream = bucket.openUploadStream(filename, {
      ...(contentType ? { metadata: { contentType } } : {})
    })
    const counter = new ByteCounter(
      options.maxBytes ?? Number.POSITIVE_INFINITY,
      options.onProgress
    )
    try {
      await pipeline(source, counter, target, options.signal ? { signal: options.signal } : {})
      return { id: target.id, bytes: counter.bytes }
    } catch (error) {
      await target.abort().catch(() => undefined)
      // A chunk write may still have been in flight when abort() removed the chunks.
      await this.provider
        .getClient(ref.connectionId)
        .db(ref.database)
        .collection(`${ref.bucket}.chunks`)
        .deleteMany({ files_id: target.id })
        .catch(() => undefined)
      throw toQueryError(error, options.signal?.aborted === true)
    }
  }

  /** Deletes files and their chunks, after the typed confirmation when required. */
  async delete(request: GridFsDeleteRequest): Promise<GridFsDeleteResponse> {
    if (await this.typedConfirmationRequired(request.connectionId)) {
      if (request.confirmName !== request.bucket) {
        throw new IpcRequestError(
          GRIDFS_ERROR_CODES.confirmationRequired,
          'The bucket name must be typed to confirm'
        )
      }
    }
    const bucket = this.bucket(request)
    let deleted = 0
    let missing = 0
    for (const payload of request.fileIds) {
      const id = decodeFileId(payload)
      try {
        await bucket.delete(id as never)
        deleted++
      } catch (error) {
        if (isFileNotFound(error)) missing++
        else throw toQueryError(error)
      }
    }
    return { deleted, missing }
  }

  async rename(request: GridFsRenameRequest): Promise<void> {
    if (request.filename.trim() === '') {
      throw new IpcRequestError(GRIDFS_ERROR_CODES.filenameRequired, 'A file name is required')
    }
    try {
      await this.bucket(request).rename(decodeFileId(request.fileId) as never, request.filename)
    } catch (error) {
      if (isFileNotFound(error)) {
        throw new IpcRequestError(GRIDFS_ERROR_CODES.fileNotFound, 'The file does not exist')
      }
      throw toQueryError(error)
    }
  }

  private readOptions(connectionId: string): {
    maxTimeMS?: number
    readPreference: ReadPreferenceMode
  } {
    const config = this.provider.getConfig(connectionId)
    const fromConnection = config.maxTimeMS
    const maxTimeMS =
      fromConnection !== undefined && fromConnection > 0
        ? fromConnection
        : (this.options.defaultMaxTimeMS?.() ?? 0)
    return {
      ...(maxTimeMS > 0 ? { maxTimeMS } : {}),
      readPreference: config.readPreference
    }
  }

  private async typedConfirmationRequired(connectionId: string): Promise<boolean> {
    if (this.options.typedConfirmationRequired) {
      return this.options.typedConfirmationRequired(connectionId)
    }
    return this.provider.getConfig(connectionId).appearance.typedConfirmation
  }

  private files(ref: BucketRef): Collection {
    return this.provider
      .getClient(ref.connectionId)
      .db(ref.database)
      .collection(`${ref.bucket}.files`)
  }

  private bucket(ref: BucketRef): GridFSBucket {
    return new GridFSBucket(this.provider.getClient(ref.connectionId).db(ref.database), {
      bucketName: ref.bucket
    })
  }
}

/** The driver's "file not found" error of delete / rename (a `MongoRuntimeError`). */
function isFileNotFound(error: unknown): boolean {
  return (
    error instanceof Error && /^File (not found for id |with id .* not found$)/s.test(error.message)
  )
}
