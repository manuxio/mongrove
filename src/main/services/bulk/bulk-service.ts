import { MongoServerError, type Collection, type Document, type MongoClient } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { parseUpdateText, type ParsedUpdate } from '@shared/bulk/parse-update'
import { parseShellField } from '@shared/query/parse-shell'
import {
  BULK_ERROR_CODES,
  DEFAULT_BULK_SAMPLES,
  MAX_BULK_SAMPLES,
  type BulkDeleteRequest,
  type BulkDeleteResponse,
  type BulkPreviewIssue,
  type BulkPreviewRequest,
  type BulkPreviewResponse,
  type BulkUpdateRequest,
  type BulkUpdateResponse
} from '@shared/types/bulk'
import { DOCUMENT_ERROR_CODES } from '@shared/types/documents'
import type { CollectionRef } from '@shared/types/explorer'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { toQueryError } from '../query/mongo-errors'
import { operationComment } from '../query/query-service'
import { previewStages } from './preview-pipeline'

export interface BulkServiceOptions {
  /**
   * Whether the connection asks for typed confirmation before destructive operations
   * (`appearance.typedConfirmation`). Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

interface RunningOperation {
  connectionId: string
  comment: string
  controller: AbortController
}

interface Context {
  collection: Collection
  comment: string
  signal: AbortSignal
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
    return new IpcRequestError(DOCUMENT_ERROR_CODES.validationFailed, error.errmsg ?? error.message)
  }
  if (!aborted && error instanceof MongoServerError && error.code === 11000) {
    return new IpcRequestError(DOCUMENT_ERROR_CODES.duplicateKey, error.errmsg ?? error.message)
  }
  return toQueryError(error, aborted)
}

/**
 * Update and delete by query for the query tabs (features/bulk-changes.md). The preview
 * counts the matching documents and shows a few of them before and after the change,
 * computed by an aggregation (never by a write). Every operation carries
 * `comment: "mongrove:<operationId>"` so that `cancel` can kill it on the server.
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
    const maxTimeMS = request.maxTimeMS && request.maxTimeMS > 0 ? request.maxTimeMS : undefined
    const timeLimit = maxTimeMS === undefined ? {} : { maxTimeMS }

    return this.run(request, async ({ collection, comment, signal }) => {
      const started = performance.now()
      const common = { ...timeLimit, comment, signal }
      const matchedCount = await collection.countDocuments(filter, common)
      const before = await collection
        .find(filter, { ...common, ...PRESERVE_TYPES, limit: sampleSize })
        .toArray()

      let issue: BulkPreviewIssue | undefined
      let after: (Document | null)[] = before.map(() => null)
      if (update) {
        const pipeline = previewStages(update)
        if (pipeline.ok) {
          // One aggregation per sample: pairing by position stays right even when the
          // pipeline drops or replaces `_id`.
          after = await Promise.all(
            before.map(async (document) => {
              const match: Document = { _id: document['_id'] }
              const [result] = await collection
                .aggregate([{ $match: match }, { $limit: 1 }, ...pipeline.stages], {
                  ...common,
                  ...PRESERVE_TYPES
                })
                .toArray()
              return result ?? null
            })
          )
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
        durationMs: Math.round(performance.now() - started)
      }
    })
  }

  /** updateMany, after the typed confirmation when the connection asks for it. */
  async update(request: BulkUpdateRequest): Promise<BulkUpdateResponse> {
    const filter = parseFilter(request.filter)
    const update = parseUpdate(request.update)
    await this.checkConfirmation(request)
    return this.run(
      request,
      async ({ collection, comment, signal }) => {
        const started = performance.now()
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
    await this.checkConfirmation(request)
    return this.run(
      request,
      async ({ collection, comment, signal }) => {
        const started = performance.now()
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
   * Stops a running operation: the call rejects with `errors:query.cancelled` and the
   * server operation is killed (`killOp`, found by its comment). Documents already changed
   * by a write stay changed. Resolves even when the operation already finished.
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
      comment: operationComment(request.operationId),
      controller
    }
    this.running.set(request.operationId, entry)
    try {
      const collection = client.db(request.database).collection(request.collection)
      return await operation({ collection, comment: entry.comment, signal: controller.signal })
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
    const admin = client.db('admin')
    try {
      const ops = await admin
        .aggregate<{ opid: unknown }>([
          { $currentOp: { localOps: true } },
          {
            $match: {
              $or: [
                { 'command.comment': operation.comment },
                { 'cursor.originatingCommand.comment': operation.comment },
                { 'originatingCommand.comment': operation.comment }
              ]
            }
          },
          { $project: { opid: 1 } }
        ])
        .toArray()
      await Promise.all(
        ops.map((op) => admin.command({ killOp: 1, op: op.opid }).catch(() => undefined))
      )
    } catch {
      // No privilege to list or kill operations: the client-side abort is all we can do.
    }
  }
}
