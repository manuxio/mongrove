import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BSON, MongoServerError, type Collection, type Document, type MongoClient } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { parseUpdateText, type ParsedUpdate } from '@shared/bulk/parse-update'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { parseShellField } from '@shared/query/parse-shell'
import {
  BULK_ERROR_CODES,
  DEFAULT_BULK_SAMPLES,
  MAX_BULK_BATCH_ERRORS,
  MAX_BULK_BATCH_SIZE,
  MAX_BULK_SAMPLES,
  MIN_BULK_BATCH_SIZE,
  type BulkBackupRequest,
  type BulkBackupResponse,
  type BulkBatchError,
  type BulkBatchSummary,
  type BulkCountRequest,
  type BulkCountResponse,
  type BulkDeleteRequest,
  type BulkDeleteResponse,
  type BulkPreviewIssue,
  type BulkPreviewRequest,
  type BulkPreviewResponse,
  type BulkProgress,
  type BulkSampleError,
  type BulkUpdateRequest,
  type BulkUpdateResponse
} from '@shared/types/bulk'
import { DOCUMENT_ERROR_CODES } from '@shared/types/documents'
import type { CollectionRef } from '@shared/types/explorer'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import {
  isConnectionLostError,
  isUnauthorizedError,
  toQueryError,
  writeErrorDetails
} from '../query/mongo-errors'
import { killCommentedOperations, newOperationComment } from '../query/kill-operations'
import { capMaxTimeMS } from '../query/time-limit'
import { backupDestinationError, type BulkBackupTargetFactory } from './backup-target'
import { previewStages } from './preview-pipeline'

export interface BulkServiceOptions {
  /**
   * Whether the connection asks for typed confirmation before destructive operations
   * (`appearance.typedConfirmation`). Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
  /** Destination of `backup` (desktop: granted path; server: download). None = refused. */
  backupTarget?: BulkBackupTargetFactory
  /**
   * Server mode: whether the user may still write to the connection. Checked again between
   * batches, so a batched change stops as soon as write access is revoked.
   */
  canWrite?: (connectionId: string) => boolean
  /**
   * Server mode: the longest `maxTimeMS` of the reads (preview, count) in ms; "no limit" and
   * longer values become this ceiling. Absent or 0 = no ceiling (desktop).
   */
  maxTimeMSCeiling?: number
}

interface RunningOperation {
  connectionId: string
  comment: string
  controller: AbortController
  /** Live state of a batched change (`progress`). */
  progress?: BulkProgress
}

interface Context {
  connectionId: string
  collection: Collection
  comment: string
  signal: AbortSignal
  /** Publishes the live progress of a batched change (the object is updated in place). */
  track: (progress: BulkProgress) => void
}

interface BatchCounts {
  matched: number
  modified: number
  deleted: number
}

/** Read options that keep every BSON type (as the query service reads documents). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

function parseFilter(text: string): Document {
  const result = parseShellField(text, 'filter')
  if (!result.ok) {
    const at = result.error.position
      ? ` at ${result.error.position.line}:${result.error.position.column}`
      : ''
    throw new IpcRequestError(result.error.code, `Invalid filter${at}`)
  }
  return result.value as Document
}

function parseUpdate(text: string): ParsedUpdate {
  const result = parseUpdateText(text)
  if (!result.ok) {
    const at = result.error.position
      ? ` at ${result.error.position.line}:${result.error.position.column}`
      : ''
    throw new IpcRequestError(result.error.code, `Invalid update${at}`)
  }
  return result.update
}

function checkBatchSize(batchSize: number | undefined): void {
  if (
    batchSize !== undefined &&
    (!Number.isInteger(batchSize) ||
      batchSize < MIN_BULK_BATCH_SIZE ||
      batchSize > MAX_BULK_BATCH_SIZE)
  ) {
    throw invalidRequest(
      `batchSize must be between ${MIN_BULK_BATCH_SIZE} and ${MAX_BULK_BATCH_SIZE}`
    )
  }
}

/** Settles with the promise, or rejects as soon as the signal aborts (writes take no signal). */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason as Error)
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason as Error)
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    )
  })
}

/** Server write errors keep the documents' codes (validation rules, duplicate key…). */
function toWriteError(error: unknown, aborted: boolean): unknown {
  if (!aborted && error instanceof MongoServerError && error.code === 121) {
    return new IpcRequestError(
      DOCUMENT_ERROR_CODES.validationFailed,
      error.errmsg ?? error.message,
      writeErrorDetails(error)
    )
  }
  if (!aborted && error instanceof MongoServerError && error.code === 11000) {
    return new IpcRequestError(
      DOCUMENT_ERROR_CODES.duplicateKey,
      error.errmsg ?? error.message,
      writeErrorDetails(error)
    )
  }
  return toQueryError(error, aborted)
}

/**
 * The error of one preview sample, when it concerns that document only (a server error such
 * as a failed `$convert`). Timeouts, missing privileges and lost connections fail the whole
 * preview: they are returned as undefined.
 */
function sampleErrorOf(error: unknown): Omit<BulkSampleError, 'index'> | undefined {
  if (!(error instanceof MongoServerError) || isConnectionLostError(error)) return undefined
  const converted = toQueryError(error)
  if (!(converted instanceof IpcRequestError) || converted.code !== QUERY_ERROR_CODES.server) {
    return undefined
  }
  return { code: converted.code, message: converted.message }
}

/**
 * The error of one batch of a batched change, when the run can go on with the next batch.
 * Lost connections and missing privileges stop the run (undefined).
 */
function batchErrorOf(error: unknown, documents: number): BulkBatchError | undefined {
  if (
    !(error instanceof MongoServerError) ||
    isConnectionLostError(error) ||
    isUnauthorizedError(error)
  ) {
    return undefined
  }
  const converted = toWriteError(error, false)
  if (!(converted instanceof IpcRequestError)) return undefined
  return {
    code: converted.code,
    message: converted.message,
    documents,
    ...(converted.details ? { details: converted.details } : {})
  }
}

/** A file system error (the write stream): `code` like ENOSPC and the failed system call. */
function fileErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  const { code, syscall } = error as NodeJS.ErrnoException
  return typeof syscall === 'string' ? (code ?? 'EIO') : undefined
}

/**
 * Update and delete by query for the query tabs (features/bulk-changes.md). The preview
 * counts the matching documents and shows a few of them before and after the change,
 * computed by an aggregation (never by a write). Every operation carries
 * `comment: "mongrove:<nonce>"` (a random nonce of the running-operation record) so that
 * `cancel` can kill exactly it on the server.
 */
export class BulkService {
  private readonly running = new Map<string, RunningOperation>()

  constructor(
    private readonly provider: ClientProvider,
    private readonly options: BulkServiceOptions = {}
  ) {}

  async preview(request: BulkPreviewRequest): Promise<BulkPreviewResponse> {
    const filter = parseFilter(request.filter)
    const update = request.kind === 'update' ? parseUpdate(request.update ?? '') : null
    const sampleSize = request.sampleSize ?? DEFAULT_BULK_SAMPLES
    if (!Number.isInteger(sampleSize) || sampleSize < 1 || sampleSize > MAX_BULK_SAMPLES) {
      throw invalidRequest(`sampleSize must be between 1 and ${MAX_BULK_SAMPLES}`)
    }
    const timeLimit = this.timeLimit(request.maxTimeMS)

    return this.run(request, async ({ collection, comment, signal }) => {
      const started = performance.now()
      const common = { ...timeLimit, comment, signal }
      const matchedCount = await collection.countDocuments(filter, common)
      const before =
        request.sampleOrder === 'random'
          ? await collection
              .aggregate([{ $match: filter }, { $sample: { size: sampleSize } }], {
                ...common,
                ...PRESERVE_TYPES
              })
              .toArray()
          : await collection
              .find(filter, { ...common, ...PRESERVE_TYPES, sort: { _id: 1 }, limit: sampleSize })
              .toArray()

      let issue: BulkPreviewIssue | undefined
      let after: (Document | null)[] = before.map(() => null)
      const sampleErrors: BulkSampleError[] = []
      if (update) {
        const pipeline = previewStages(update)
        if (pipeline.ok) {
          // One aggregation per sample: pairing by position stays right even when the
          // pipeline drops or replaces `_id`, the server evaluates the expressions exactly,
          // and an error (e.g. a `$convert` of a bad value) concerns one sample only.
          after = await Promise.all(
            before.map(async (document, index) => {
              const match: Document = { _id: document['_id'] as unknown }
              try {
                const [result] = await collection
                  .aggregate([{ $match: match }, { $limit: 1 }, ...pipeline.stages], {
                    ...common,
                    ...PRESERVE_TYPES
                  })
                  .toArray()
                return result ?? null
              } catch (error) {
                const sampleError = signal.aborted ? undefined : sampleErrorOf(error)
                if (!sampleError) throw error
                sampleErrors.push({ index, ...sampleError })
                return null
              }
            })
          )
          sampleErrors.sort((a, b) => a.index - b.index)
        } else {
          issue = pipeline.issue
        }
      }
      return {
        matchedCount,
        emptyFilter: Object.keys(filter).length === 0,
        samples: toIpc(
          before.map((document, index) => ({ before: document, after: after[index] }))
        ),
        ...(issue ? { issue } : {}),
        sampleErrors,
        durationMs: Math.round(performance.now() - started)
      }
    })
  }

  /** countDocuments of the filter (live count while the filter is edited). */
  async count(request: BulkCountRequest): Promise<BulkCountResponse> {
    const filter = parseFilter(request.filter)
    const timeLimit = this.timeLimit(request.maxTimeMS)
    return this.run(request, async ({ collection, comment, signal }) => {
      const started = performance.now()
      const count = await collection.countDocuments(filter, { ...timeLimit, comment, signal })
      return {
        count,
        emptyFilter: Object.keys(filter).length === 0,
        durationMs: Math.round(performance.now() - started)
      }
    })
  }

  /**
   * updateMany, after the typed confirmation when the connection asks for it. With
   * `batchSize`, the change is applied batch by batch (see `runBatches`).
   */
  async update(request: BulkUpdateRequest): Promise<BulkUpdateResponse> {
    const filter = parseFilter(request.filter)
    const update = parseUpdate(request.update)
    checkBatchSize(request.batchSize)
    await this.checkConfirmation(request)
    const batchSize = request.batchSize
    return this.run(
      request,
      async (context) => {
        const started = performance.now()
        const { collection, comment, signal } = context
        if (batchSize !== undefined) {
          const { progress, batch } = await this.runBatches(
            context,
            filter,
            batchSize,
            async (batchFilter) => {
              const result = await collection.updateMany(batchFilter, update.value, { comment })
              return { matched: result.matchedCount, modified: result.modifiedCount, deleted: 0 }
            }
          )
          return {
            matchedCount: progress.matched,
            modifiedCount: progress.modified,
            durationMs: Math.round(performance.now() - started),
            batch
          }
        }
        const result = await untilAborted(
          collection.updateMany(filter, update.value, { comment }),
          signal
        )
        return {
          matchedCount: result.matchedCount,
          modifiedCount: result.modifiedCount,
          durationMs: Math.round(performance.now() - started)
        }
      },
      toWriteError
    )
  }

  /** deleteMany, after the typed confirmation when the connection asks for it. */
  async delete(request: BulkDeleteRequest): Promise<BulkDeleteResponse> {
    const filter = parseFilter(request.filter)
    checkBatchSize(request.batchSize)
    await this.checkConfirmation(request)
    const batchSize = request.batchSize
    return this.run(
      request,
      async (context) => {
        const started = performance.now()
        const { collection, comment, signal } = context
        if (batchSize !== undefined) {
          const { progress, batch } = await this.runBatches(
            context,
            filter,
            batchSize,
            async (batchFilter) => {
              const result = await collection.deleteMany(batchFilter, { comment })
              return { matched: 0, modified: 0, deleted: result.deletedCount }
            }
          )
          return {
            deletedCount: progress.deleted,
            durationMs: Math.round(performance.now() - started),
            batch
          }
        }
        const result = await untilAborted(collection.deleteMany(filter, { comment }), signal)
        return {
          deletedCount: result.deletedCount,
          durationMs: Math.round(performance.now() - started)
        }
      },
      toWriteError
    )
  }

  /**
   * Writes every document matching the filter to the backup target as a JSON array of
   * canonical EJSON documents (`[\n`, documents separated by `,\n`, `\n]\n`; no match gives
   * `[\n]\n`). Streams with backpressure; `cancel` stops it and removes the partial file.
   */
  async backup(request: BulkBackupRequest): Promise<BulkBackupResponse> {
    const filter = parseFilter(request.filter)
    const targetFor = this.options.backupTarget
    if (!targetFor) throw backupDestinationError('Backups are not available')
    return this.run(request, async ({ collection, comment, signal }) => {
      const started = performance.now()
      const target = await targetFor(request)
      let documents = 0
      let bytes = 0
      const cursor = collection.find(filter, { ...PRESERVE_TYPES, comment, signal })
      async function* chunks(): AsyncGenerator<Buffer> {
        try {
          const counted = (text: string): Buffer => {
            const chunk = Buffer.from(text, 'utf8')
            bytes += chunk.length
            return chunk
          }
          yield counted('[\n')
          for await (const document of cursor) {
            const separator = documents === 0 ? '' : ',\n'
            documents += 1
            yield counted(separator + BSON.EJSON.stringify(document, { relaxed: false }))
          }
          yield counted(documents === 0 ? ']\n' : '\n]\n')
        } finally {
          await cursor.close().catch(() => undefined)
        }
      }
      let located: Pick<BulkBackupResponse, 'path' | 'download'>
      try {
        await pipeline(Readable.from(chunks()), createWriteStream(target.path, { mode: 0o600 }), {
          signal
        })
        located = await target.finish(bytes)
      } catch (error) {
        await target.discard()
        const code = signal.aborted ? undefined : fileErrorCode(error)
        if (code !== undefined) {
          throw new IpcRequestError(
            BULK_ERROR_CODES.backupFailed,
            `Writing the backup file failed (${code})`
          )
        }
        throw error
      }
      return {
        documents,
        bytes,
        durationMs: Math.round(performance.now() - started),
        ...located
      }
    })
  }

  /** Live state of a running batched change; null when idle or not batched. */
  progress(operationId: string): BulkProgress | null {
    const progress = this.running.get(operationId)?.progress
    return progress ? { ...progress } : null
  }

  /**
   * Stops a running operation: the call rejects with `errors:query.cancelled` and the
   * server operation is killed (`killOp`, found by its comment). Documents already changed
   * by a write stay changed. A batched change instead stops between batches and resolves
   * with the partial counts (`batch.stopped`). Resolves even when the operation already
   * finished.
   */
  async cancel(operationId: string): Promise<void> {
    const operation = this.running.get(operationId)
    if (!operation) return
    operation.controller.abort(new Error('Operation cancelled'))
    await this.killServerOperations(operation)
  }

  /** Cancels every running operation, or only those of one connection. */
  async cancelAll(connectionId?: string): Promise<void> {
    const ids = [...this.running.entries()]
      .filter(([, op]) => connectionId === undefined || op.connectionId === connectionId)
      .map(([id]) => id)
    await Promise.all(ids.map((id) => this.cancel(id)))
  }

  runningOperations(): string[] {
    return [...this.running.keys()]
  }

  private timeLimit(maxTimeMS: number | undefined): { maxTimeMS?: number } {
    const capped = capMaxTimeMS(maxTimeMS ?? 0, this.options.maxTimeMSCeiling)
    return capped > 0 ? { maxTimeMS: capped } : {}
  }

  /**
   * Batched change: one cursor reads the matching `_id`s in `_id` order (a single cursor,
   * so mixed `_id` types are all visited; ranges like `$gt: lastId` are type-bracketed and
   * would skip some), and `write` is applied to `{ $and: [filter, { _id: { $in: ids } }] }`
   * for every `batchSize` ids. A batch refused by the server is recorded and the run goes
   * on. When the operation is cancelled the run stops between batches (the in-flight write
   * is killed) and resolves with the partial counts.
   */
  private async runBatches(
    { connectionId, collection, comment, signal, track }: Context,
    filter: Document,
    batchSize: number,
    write: (batchFilter: Document) => Promise<BatchCounts>
  ): Promise<{ progress: BulkProgress; batch: BulkBatchSummary }> {
    const progress: BulkProgress = {
      processed: 0,
      matched: 0,
      modified: 0,
      deleted: 0,
      batches: 0,
      failedBatches: 0
    }
    track(progress)
    const batch: BulkBatchSummary = {
      batches: 0,
      failedBatches: 0,
      failedDocuments: 0,
      errors: [],
      stopped: false
    }
    const cursor = collection.find(filter, {
      projection: { _id: 1 },
      sort: { _id: 1 },
      ...PRESERVE_TYPES,
      comment,
      signal
    })

    /** Applies one batch; false when the run was stopped. */
    const apply = async (ids: unknown[]): Promise<boolean> => {
      if (signal.aborted) return false
      // Access may be revoked while a long change runs: stop before the next batch.
      if (this.options.canWrite && !this.options.canWrite(connectionId)) return false
      try {
        const counts = await untilAborted(write({ $and: [filter, { _id: { $in: ids } }] }), signal)
        progress.matched += counts.matched
        progress.modified += counts.modified
        progress.deleted += counts.deleted
      } catch (error) {
        if (signal.aborted) return false
        const batchError = batchErrorOf(error, ids.length)
        if (!batchError) throw error
        progress.failedBatches += 1
        batch.failedDocuments += ids.length
        if (batch.errors.length < MAX_BULK_BATCH_ERRORS) batch.errors.push(batchError)
      }
      progress.processed += ids.length
      progress.batches += 1
      return true
    }

    try {
      let ids: unknown[] = []
      for (;;) {
        if (signal.aborted) {
          batch.stopped = true
          break
        }
        let next: Document | null
        try {
          next = await cursor.next()
        } catch (error) {
          if (signal.aborted) {
            batch.stopped = true
            break
          }
          throw error
        }
        if (next !== null) ids.push(next['_id'])
        if (ids.length >= batchSize || (next === null && ids.length > 0)) {
          const current = ids
          ids = []
          if (!(await apply(current))) {
            batch.stopped = true
            break
          }
        }
        if (next === null) break
      }
    } finally {
      await cursor.close().catch(() => undefined)
    }
    batch.batches = progress.batches
    batch.failedBatches = progress.failedBatches
    return { progress: { ...progress }, batch }
  }

  private async checkConfirmation(
    request: CollectionRef & { confirmName?: string }
  ): Promise<void> {
    const required = this.options.typedConfirmationRequired
      ? await this.options.typedConfirmationRequired(request.connectionId)
      : this.provider.getConfig(request.connectionId).appearance.typedConfirmation
    if (required && request.confirmName !== request.collection) {
      throw new IpcRequestError(
        BULK_ERROR_CODES.confirmationRequired,
        'The collection name must be typed to confirm'
      )
    }
  }

  private async run<T>(
    request: CollectionRef & { operationId: string },
    operation: (context: Context) => Promise<T>,
    toError: (error: unknown, aborted: boolean) => unknown = toQueryError
  ): Promise<T> {
    if (this.running.has(request.operationId)) {
      throw invalidRequest('operationId is already in use')
    }
    const client = this.provider.getClient(request.connectionId)
    const controller = new AbortController()
    const entry: RunningOperation = {
      connectionId: request.connectionId,
      comment: newOperationComment(),
      controller
    }
    this.running.set(request.operationId, entry)
    try {
      const collection = client.db(request.database).collection(request.collection)
      return await operation({
        connectionId: request.connectionId,
        collection,
        comment: entry.comment,
        signal: controller.signal,
        track: (progress) => {
          entry.progress = progress
        }
      })
    } catch (error) {
      throw toError(error, controller.signal.aborted)
    } finally {
      if (this.running.get(request.operationId) === entry) this.running.delete(request.operationId)
    }
  }

  private async killServerOperations(operation: RunningOperation): Promise<void> {
    let client: MongoClient
    try {
      client = this.provider.getClient(operation.connectionId)
    } catch {
      return
    }
    await killCommentedOperations(client, operation.comment)
  }
}
