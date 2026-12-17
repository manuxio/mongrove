import type { CollationOptions, Collection, Document, ReadPreferenceMode } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import type { ChartReadRequest, ChartReadResponse } from '@shared/types/charts'
import { invalidRequest } from '../../ipc/errors'
import { parseOptions, readPipeline } from '../aggregation/aggregation-service'
import type { ClientProvider } from '../connections/client-provider'
import { killCommentedOperations, newOperationComment } from '../query/kill-operations'
import { toQueryError } from '../query/mongo-errors'
import { parseQuery } from '../query/query-service'
import { capMaxTimeMS } from '../query/time-limit'

export interface ChartDataServiceOptions {
  /** Default query timeout from Settings (ms, 0 = none), used when neither tab nor connection set one. */
  defaultMaxTimeMS?: () => number
  /**
   * Server mode: the longest `maxTimeMS` any operation may have (ms). "No limit" and longer
   * values become this ceiling. Absent or 0 = no ceiling (desktop).
   */
  maxTimeMSCeiling?: number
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
}

/** Read options that keep every BSON type (Int32/Double/Long wrappers, BSON regexes). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

/**
 * Inclusion projection of the fields a chart uses, plus `_id` (to open a point's document).
 * A path under another listed path is dropped (MongoDB refuses "path collisions").
 */
export function chartProjection(fields: readonly string[]): Document {
  const unique = [...new Set([...fields, '_id'])].sort()
  const kept = unique.filter(
    (path) => !unique.some((other) => other !== path && path.startsWith(`${other}.`))
  )
  return Object.fromEntries(kept.map((path) => [path, 1]))
}

/**
 * Reads the documents of the Chart view (features/query-charts.md): the query's (filter,
 * projection, sort, skip; its limit caps the chart's) or the pipeline's (followed by `$sort`,
 * `$limit` and `$project`), only the fields used, at most `limit`. Read only: `$out` /
 * `$merge` are refused. Every operation carries `comment: "mongrove:<nonce>"` (a random
 * nonce of the running-operation record) so that `cancel` can kill exactly it on the server.
 */
export class ChartDataService {
  private readonly running = new Map<string, RunningOperation>()

  constructor(
    private readonly provider: ClientProvider,
    private readonly options: ChartDataServiceOptions = {}
  ) {}

  async read(request: ChartReadRequest): Promise<ChartReadResponse> {
    const projection = request.fields ? chartProjection(request.fields) : undefined
    const sort = request.sort ? { [request.sort.field]: request.sort.direction } : undefined
    if (request.source.kind === 'find') {
      const query = request.source.query
      const parsed = parseQuery(query)
      const limit = query.limit > 0 ? Math.min(query.limit, request.limit) : request.limit
      return this.run(request, async (collection, common) => {
        const cursor = collection.find(parsed.filter, {
          ...common,
          ...PRESERVE_TYPES,
          projection: projection ?? parsed.projection,
          sort: sort ?? parsed.sort,
          ...(query.skip > 0 ? { skip: query.skip } : {}),
          limit
        })
        try {
          return await cursor.toArray()
        } finally {
          await cursor.close().catch(() => undefined)
        }
      })
    }
    const source = request.source
    const pipeline = [
      ...readPipeline(source.stages),
      ...(sort ? [{ $sort: sort }] : []),
      { $limit: request.limit },
      ...(projection ? [{ $project: projection }] : [])
    ]
    const parsed = parseOptions(source)
    return this.run(request, async (collection, common) => {
      const cursor = collection.aggregate(pipeline, {
        ...common,
        ...PRESERVE_TYPES,
        allowDiskUse: parsed.allowDiskUse,
        // The server checks the collation's fields (locale, strength…) and reports mistakes.
        ...(parsed.collation ? { collation: parsed.collation as unknown as CollationOptions } : {}),
        ...(parsed.hint === undefined ? {} : { hint: parsed.hint }),
        ...(parsed.let ? { let: parsed.let } : {})
      })
      try {
        return await cursor.toArray()
      } finally {
        await cursor.close().catch(() => undefined)
      }
    })
  }

  /**
   * Stops a running read: aborts it on the client (the promise rejects with
   * `errors:query.cancelled`) and kills it on the server. Resolves when already finished.
   */
  async cancel(operationId: string): Promise<void> {
    const operation = this.running.get(operationId)
    if (!operation) return
    operation.controller.abort(new Error('Operation cancelled'))
    let client
    try {
      client = this.provider.getClient(operation.connectionId)
    } catch {
      return
    }
    await killCommentedOperations(client, operation.comment)
  }

  /** Cancels every running read, or only those of one connection (access revoked). */
  async cancelAll(connectionId?: string): Promise<void> {
    const ids = [...this.running.entries()]
      .filter(([, op]) => connectionId === undefined || op.connectionId === connectionId)
      .map(([id]) => id)
    await Promise.all(ids.map((id) => this.cancel(id)))
  }

  runningOperations(): string[] {
    return [...this.running.keys()]
  }

  private async run(
    request: ChartReadRequest,
    operation: (collection: Collection, common: CommonOptions) => Promise<Document[]>
  ): Promise<ChartReadResponse> {
    if (this.running.has(request.operationId)) {
      throw invalidRequest('operationId is already in use')
    }
    const client = this.provider.getClient(request.connectionId)
    const config = this.provider.getConfig(request.connectionId)
    const maxTimeMS = capMaxTimeMS(
      this.resolveMaxTimeMS(request.maxTimeMS, config.maxTimeMS),
      this.options.maxTimeMSCeiling
    )
    const controller = new AbortController()
    const entry: RunningOperation = {
      connectionId: request.connectionId,
      comment: newOperationComment(),
      controller
    }
    this.running.set(request.operationId, entry)
    const started = performance.now()
    try {
      const collection = client.db(request.database).collection(request.collection)
      const documents = await operation(collection, {
        ...(maxTimeMS > 0 ? { maxTimeMS } : {}),
        comment: entry.comment,
        readPreference: request.readPreference ?? config.readPreference,
        signal: controller.signal
      })
      return { documents: toIpc(documents), durationMs: Math.round(performance.now() - started) }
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
}
