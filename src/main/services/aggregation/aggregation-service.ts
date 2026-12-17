import type {
  CollationOptions,
  Collection,
  Document,
  MongoClient,
  ReadPreferenceMode
} from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { AGGREGATION_ERROR_CODES } from '@shared/aggregation/error-codes'
import { isWriteOperator } from '@shared/aggregation/operators'
import { parseAggregationOptions, type ParsedAggregationOptions } from '@shared/aggregation/options'
import { parsePipeline, writeTargetOf } from '@shared/aggregation/pipeline'
import type {
  AggregateCountRequest,
  AggregateCountResponse,
  AggregateExplainRequest,
  AggregateExplainResponse,
  AggregateRequest,
  AggregateResponse,
  AggregateWriteRequest,
  AggregateWriteResponse,
  AggregationRequestBase,
  PipelineStageText,
  StagePreviewRequest,
  StagePreviewResponse
} from '@shared/types/aggregation'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { buildExplainPlan } from '../query/explain-plan'
import { summarizeExplain } from '../query/explain-summary'
import { toQueryError } from '../query/mongo-errors'
import { operationComment } from '../query/query-service'

export interface AggregationServiceOptions {
  /** Default query timeout from Settings (ms, 0 = none), used when neither tab nor connection set one. */
  defaultMaxTimeMS?: () => number
  /**
   * Whether a write (`$out` / `$merge`) needs the target collection's name typed. Defaults to
   * the connection's `appearance.typedConfirmation` from the provider.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

interface RunningOperation {
  connectionId: string
  comment: string
  controller: AbortController
}

interface CommonOptions {
  maxTimeMS?: number
  comment: string
  readPreference: ReadPreferenceMode
  signal: AbortSignal
  /** Options panel: allowDiskUse, collation, hint, let. */
  allowDiskUse: boolean
  collation?: CollationOptions
  hint?: string | Document
  let?: Document
}

/**
 * The Options panel parsed again (never trusted from the renderer). `bypassDocumentValidation`
 * is returned apart: only write runs send it.
 */
export function parseOptions(
  request: Pick<AggregationRequestBase, 'options'>
): ParsedAggregationOptions {
  const result = parseAggregationOptions(request.options)
  if (!result.ok) {
    throw new IpcRequestError(
      AGGREGATION_ERROR_CODES.invalidOptions,
      `Invalid option ${result.field}`
    )
  }
  return result.value
}

/** Read options that keep every BSON type (Int32/Double/Long wrappers, BSON regexes). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

/** Parses the stages again (never trusts the renderer); throws a translated error. */
function parseStages(stages: readonly PipelineStageText[]): Document[] {
  const result = parsePipeline(stages)
  if (!result.ok) {
    const at = result.error.position
      ? ` at ${result.error.position.line}:${result.error.position.column}`
      : ''
    throw new IpcRequestError(result.error.code, `Invalid stage ${result.index + 1}${at}`)
  }
  return result.pipeline
}

/** A pipeline that must not write: `$out` / `$merge` are refused. */
export function readPipeline(stages: readonly PipelineStageText[]): Document[] {
  if (stages.some((stage) => isWriteOperator(stage.operator))) {
    throw new IpcRequestError(
      AGGREGATION_ERROR_CODES.writeNotAllowed,
      '$out and $merge run only after confirmation'
    )
  }
  return parseStages(stages)
}

/**
 * Runs aggregation pipelines for the aggregation editor (PROJECT.md §5,
 * `features/aggregation-editor.md`): a page of the result, the per-stage previews, the
 * count, explain and — only on its own channel, after the user confirmed it — pipelines that
 * end with `$out` / `$merge`. Every operation carries `comment: "mongrove:<operationId>"` so
 * that `cancel` can find and kill it on the server, like the query tab's operations.
 */
export class AggregationService {
  private readonly running = new Map<string, RunningOperation>()

  constructor(
    private readonly provider: ClientProvider,
    private readonly options: AggregationServiceOptions = {}
  ) {}

  /** One page: the pipeline followed by `$skip` / `$limit` (one extra document for hasMore). */
  async aggregate(request: AggregateRequest): Promise<AggregateResponse> {
    const pipeline = readPipeline(request.stages)
    const skip = request.page * request.pageSize
    const paged = [
      ...pipeline,
      ...(skip > 0 ? [{ $skip: skip }] : []),
      { $limit: request.pageSize + 1 }
    ]
    return this.run(request, async (collection, common) => {
      const started = performance.now()
      const documents = await this.toArray(collection, paged, common)
      const hasMore = documents.length > request.pageSize
      if (hasMore) documents.length = request.pageSize
      return {
        documents: toIpc(documents),
        firstIndex: skip,
        hasMore,
        durationMs: Math.round(performance.now() - started)
      }
    })
  }

  /** The first `limit` documents leaving the stages (input or output of a stage). */
  async preview(request: StagePreviewRequest): Promise<StagePreviewResponse> {
    const pipeline = [...readPipeline(request.stages), { $limit: request.limit }]
    return this.run(request, async (collection, common) => {
      const started = performance.now()
      const documents = await this.toArray(collection, pipeline, common)
      return { documents: toIpc(documents), durationMs: Math.round(performance.now() - started) }
    })
  }

  /** Number of documents the pipeline returns. */
  async count(request: AggregateCountRequest): Promise<AggregateCountResponse> {
    const pipeline = [...readPipeline(request.stages), { $count: 'count' }]
    return this.run(request, async (collection, common) => {
      const started = performance.now()
      const [result] = await this.toArray(collection, pipeline, { ...common, preserve: false })
      const value: unknown = result?.count
      return {
        count: typeof value === 'number' ? value : Number(value ?? 0),
        durationMs: Math.round(performance.now() - started)
      }
    })
  }

  /** explain of the pipeline (`executionStats` by default), with the visual plan. */
  async explain(request: AggregateExplainRequest): Promise<AggregateExplainResponse> {
    const pipeline = readPipeline(request.stages)
    return this.run(request, async (collection, common) => {
      const cursor = collection.aggregate(pipeline, common)
      try {
        const verbosity = request.verbosity ?? 'executionStats'
        const raw = await cursor.explain(verbosity)
        return {
          summary: summarizeExplain(raw),
          plan: buildExplainPlan(raw, verbosity),
          raw: toIpc(raw)
        }
      } finally {
        await cursor.close().catch(() => undefined)
      }
    })
  }

  /**
   * Runs a pipeline that ends with `$out` / `$merge` (the user confirmed it). Always on the
   * primary: the write stage needs it on most server versions.
   */
  async write(request: AggregateWriteRequest): Promise<AggregateWriteResponse> {
    const last = request.stages[request.stages.length - 1]
    if (!last || !isWriteOperator(last.operator)) {
      throw new IpcRequestError(
        AGGREGATION_ERROR_CODES.writeMissing,
        'The last stage must be $out or $merge'
      )
    }
    const pipeline = parseStages(request.stages)
    const target = writeTargetOf(pipeline[pipeline.length - 1], request.database)
    if (!target) {
      throw new IpcRequestError(
        AGGREGATION_ERROR_CODES.writeMissing,
        'The $out / $merge stage names no collection'
      )
    }
    const required = this.options.typedConfirmationRequired
      ? await this.options.typedConfirmationRequired(request.connectionId)
      : this.provider.getConfig(request.connectionId).appearance.typedConfirmation
    if (required && request.confirmName !== target.collection) {
      throw new IpcRequestError(
        AGGREGATION_ERROR_CODES.confirmationRequired,
        'The target collection name must be typed to confirm'
      )
    }
    const bypass = parseOptions(request).bypassDocumentValidation
    return this.run({ ...request, readPreference: 'primary' }, async (collection, common) => {
      const started = performance.now()
      await this.toArray(collection, pipeline, {
        ...common,
        ...(bypass ? { bypassDocumentValidation: true } : {})
      })
      return {
        target: `${target.database}.${target.collection}`,
        durationMs: Math.round(performance.now() - started)
      }
    })
  }

  /**
   * Stops a running operation: aborts it on the client (the promise rejects with
   * `errors:query.cancelled`) and kills it on the server with `killOp`.
   */
  async cancel(operationId: string): Promise<void> {
    const operation = this.running.get(operationId)
    if (!operation) return
    operation.controller.abort(new Error('Operation cancelled'))
    await this.killServerOperations(operation)
  }

  /** Cancels every running operation, or only those of one connection (access revoked). */
  async cancelAll(connectionId?: string): Promise<void> {
    const ids = [...this.running.entries()]
      .filter(([, op]) => connectionId === undefined || op.connectionId === connectionId)
      .map(([id]) => id)
    await Promise.all(ids.map((id) => this.cancel(id)))
  }

  runningOperations(): string[] {
    return [...this.running.keys()]
  }

  private async toArray(
    collection: Collection,
    pipeline: Document[],
    common: CommonOptions & { preserve?: boolean; bypassDocumentValidation?: boolean }
  ): Promise<Document[]> {
    const { preserve = true, ...options } = common
    const cursor = collection.aggregate(pipeline, {
      ...options,
      ...(preserve ? PRESERVE_TYPES : {})
    })
    try {
      return await cursor.toArray()
    } finally {
      await cursor.close().catch(() => undefined)
    }
  }

  private async run<T>(
    request: AggregationRequestBase,
    operation: (collection: Collection, common: CommonOptions) => Promise<T>
  ): Promise<T> {
    if (this.running.has(request.operationId)) {
      throw invalidRequest('operationId is already in use')
    }
    const parsed = parseOptions(request)
    const client = this.provider.getClient(request.connectionId)
    const config = this.provider.getConfig(request.connectionId)
    const maxTimeMS = this.resolveMaxTimeMS(request.maxTimeMS, config.maxTimeMS)
    const controller = new AbortController()
    const entry: RunningOperation = {
      connectionId: request.connectionId,
      comment: operationComment(request.operationId),
      controller
    }
    this.running.set(request.operationId, entry)
    try {
      const collection = client.db(request.database).collection(request.collection)
      return await operation(collection, {
        ...(maxTimeMS > 0 ? { maxTimeMS } : {}),
        comment: entry.comment,
        readPreference: request.readPreference ?? config.readPreference,
        signal: controller.signal,
        allowDiskUse: parsed.allowDiskUse,
        // The server checks the collation's fields (locale, strength…) and reports mistakes.
        ...(parsed.collation ? { collation: parsed.collation as unknown as CollationOptions } : {}),
        ...(parsed.hint === undefined ? {} : { hint: parsed.hint }),
        ...(parsed.let ? { let: parsed.let } : {})
      })
    } catch (error) {
      throw toQueryError(error, controller.signal.aborted)
    } finally {
      if (this.running.get(request.operationId) === entry) this.running.delete(request.operationId)
    }
  }

  /** Tab value (0 = none) → connection value → Settings default → none. */
  private resolveMaxTimeMS(fromRequest: number | undefined, fromConnection?: number): number {
    if (fromRequest !== undefined) return fromRequest
    if (fromConnection !== undefined && fromConnection > 0) return fromConnection
    return this.options.defaultMaxTimeMS?.() ?? 0
  }

  private async killServerOperations(operation: RunningOperation): Promise<void> {
    let client: MongoClient
    try {
      client = this.provider.getClient(operation.connectionId)
    } catch {
      return
    }
    const admin = client.db('admin')
    const comment = operation.comment
    try {
      const ops = await admin
        .aggregate<{ opid: unknown }>([
          { $currentOp: { localOps: true } },
          {
            $match: {
              $or: [
                { 'command.comment': comment },
                { 'command.explain.comment': comment },
                { 'cursor.originatingCommand.comment': comment },
                { 'originatingCommand.comment': comment }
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
