import type { Document } from 'mongodb'
import type {
  SchemaAnalysis,
  SchemaAnalysisProgress,
  SchemaAnalysisRequest
} from '@shared/types/schema-analysis'
import { invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { killCommentedOperations, newOperationComment } from '../query/kill-operations'
import { toQueryError } from '../query/mongo-errors'
import { parseQuery } from '../query/query-service'
import { capMaxTimeMS } from '../query/time-limit'
import { SchemaAnalyzer } from './schema-analyzer'

export interface SchemaAnalysisServiceOptions {
  /** Default query timeout from Settings (ms, 0 = none), used when neither request nor connection set one. */
  defaultMaxTimeMS?: () => number
  /**
   * Server mode: the longest `maxTimeMS` any operation may have (ms). "No limit" and longer
   * values become this ceiling. Absent or 0 = no ceiling (desktop).
   */
  maxTimeMSCeiling?: number
}

interface RunningAnalysis {
  connectionId: string
  comment: string
  controller: AbortController
  progress: SchemaAnalysisProgress
}

/** Documents per batch: progress moves at least this often. */
const BATCH_SIZE = 500

/** The `$sample` pipeline of an analysis, after the optional filter. */
export function analysisPipeline(filter: Document | undefined, sampleSize: number): Document[] {
  const match = filter && Object.keys(filter).length > 0 ? [{ $match: filter }] : []
  return [...match, { $sample: { size: sampleSize } }]
}

/**
 * Schema analysis of a collection (features/schema-analysis.md): reads a random sample with
 * `$sample` (after the user's filter, when given) and summarises it per field path. Runs only
 * when asked; progress can be polled and the operation cancelled (client abort + `killOp` of
 * the operations that carry `comment: "mongrove:<nonce>"`, a random nonce of the
 * running-analysis record). Read only.
 */
export class SchemaAnalysisService {
  private readonly running = new Map<string, RunningAnalysis>()

  constructor(
    private readonly provider: ClientProvider,
    private readonly options: SchemaAnalysisServiceOptions = {}
  ) {}

  async analyze(request: SchemaAnalysisRequest): Promise<SchemaAnalysis> {
    if (this.running.has(request.operationId)) {
      throw invalidRequest('operationId is already in use')
    }
    const filterText = request.filter ?? ''
    // The filter is parsed with the shell parser (never evaluated); syntax errors are reported.
    const filter =
      filterText.trim() === ''
        ? undefined
        : parseQuery({ filter: filterText, projection: '', sort: '', skip: 0, limit: 0 }).filter
    const client = this.provider.getClient(request.connectionId)
    const config = this.provider.getConfig(request.connectionId)
    const maxTimeMS = capMaxTimeMS(
      this.resolveMaxTimeMS(request.maxTimeMS, config.maxTimeMS),
      this.options.maxTimeMSCeiling
    )
    const controller = new AbortController()
    const entry: RunningAnalysis = {
      connectionId: request.connectionId,
      comment: newOperationComment(),
      controller,
      progress: { sampled: 0, sampleSize: request.sampleSize }
    }
    this.running.set(request.operationId, entry)
    const started = performance.now()
    const analyzer = new SchemaAnalyzer()
    try {
      const cursor = client
        .db(request.database)
        .collection(request.collection)
        .aggregate(analysisPipeline(filter, request.sampleSize), {
          ...(maxTimeMS > 0 ? { maxTimeMS } : {}),
          comment: entry.comment,
          readPreference: request.readPreference ?? config.readPreference,
          signal: controller.signal,
          batchSize: BATCH_SIZE,
          // A large sample may need more memory than an in-memory sort allows.
          allowDiskUse: true,
          // Exact types: Int32 vs Double vs Long, regexes as BSONRegExp.
          promoteValues: false,
          promoteLongs: false,
          bsonRegExp: true
        })
      try {
        for await (const document of cursor) {
          analyzer.add(document)
          entry.progress.sampled = analyzer.sampled
        }
      } finally {
        await cursor.close().catch(() => undefined)
      }
    } catch (error) {
      throw toQueryError(error, controller.signal.aborted)
    } finally {
      if (this.running.get(request.operationId) === entry) this.running.delete(request.operationId)
    }
    return {
      database: request.database,
      collection: request.collection,
      sampleSize: request.sampleSize,
      sampled: analyzer.sampled,
      filter: filterText,
      fields: analyzer.fields(),
      truncated: analyzer.truncated,
      durationMs: Math.round(performance.now() - started),
      analyzedAt: new Date().toISOString()
    }
  }

  /** Documents read so far by a running analysis; null when it is not running. */
  progress(operationId: string): SchemaAnalysisProgress | null {
    const progress = this.running.get(operationId)?.progress
    return progress ? { ...progress } : null
  }

  /**
   * Stops a running analysis: aborts it on the client (the promise rejects with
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

  /** Cancels every running analysis, or only those of one connection. */
  async cancelAll(connectionId?: string): Promise<void> {
    const ids = [...this.running.entries()]
      .filter(([, op]) => connectionId === undefined || op.connectionId === connectionId)
      .map(([id]) => id)
    await Promise.all(ids.map((id) => this.cancel(id)))
  }

  runningOperations(): string[] {
    return [...this.running.keys()]
  }

  /** Request value (0 = none) → connection value → Settings default → none. */
  private resolveMaxTimeMS(fromRequest: number | undefined, fromConnection?: number): number {
    if (fromRequest !== undefined) return fromRequest
    if (fromConnection !== undefined && fromConnection > 0) return fromConnection
    return this.options.defaultMaxTimeMS?.() ?? 0
  }
}
