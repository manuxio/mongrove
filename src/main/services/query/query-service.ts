import type { Collection, Document, MongoClient, ReadPreferenceMode } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import { effectiveWindow } from '@shared/query/pagination'
import { parseShellField, type ShellFieldKind } from '@shared/query/parse-shell'
import type { CollectionRef } from '@shared/types/explorer'
import type {
  CountRequest,
  CountResponse,
  ExplainRequest,
  ExplainResponse,
  FindRequest,
  FindResponse,
  NextGroupRequest,
  QueryOptions,
  QueryText
} from '@shared/types/query'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { buildExplainPlan } from './explain-plan'
import { summarizeExplain } from './explain-summary'
import { killCommentedOperations, newOperationComment } from './kill-operations'
import { toQueryError } from './mongo-errors'
import { OpenReads, PageReader, type PageGroup } from './page-reader'
import { capMaxTimeMS } from './time-limit'

export interface QueryServiceOptions {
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

export interface ParsedQuery {
  filter: Document
  projection: Document | undefined
  sort: Document | undefined
}

/** Options shared by find / count / explain. */
interface CommonOptions {
  maxTimeMS?: number
  comment: string
  readPreference: ReadPreferenceMode
  signal: AbortSignal
}

/** Read options that keep every BSON type (Int32/Double/Long wrappers, BSON regexes). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

function parseField(text: string, kind: ShellFieldKind): Document {
  const result = parseShellField(text, kind)
  if (!result.ok) {
    const at = result.error.position
      ? ` at ${result.error.position.line}:${result.error.position.column}`
      : ''
    throw new IpcRequestError(result.error.code, `Invalid ${kind}${at}`)
  }
  return result.value as Document
}

function nonEmpty(doc: Document): Document | undefined {
  return Object.keys(doc).length > 0 ? doc : undefined
}

function toResponse(group: PageGroup, firstIndex: number): FindResponse {
  return { ...group, documents: toIpc(group.documents), firstIndex }
}

export function parseQuery(query: QueryText): ParsedQuery {
  return {
    filter: parseField(query.filter, 'filter'),
    projection: nonEmpty(parseField(query.projection, 'projection')),
    sort: nonEmpty(parseField(query.sort, 'sort'))
  }
}

/**
 * Runs find / count / explain for the query tabs (§4, §16). Every operation carries
 * `comment: "mongrove:<nonce>"`, a random nonce kept in the running-operation record (never
 * the caller's `operationId`), so that `cancel` finds exactly this operation on the server.
 */
export class QueryService {
  private readonly running = new Map<string, RunningOperation>()
  private readonly reads = new OpenReads((id) => this.running.delete(id))

  constructor(
    private readonly provider: ClientProvider,
    private readonly options: QueryServiceOptions = {}
  ) {}

  async find(request: FindRequest): Promise<FindResponse> {
    const parsed = parseQuery(request.query)
    const window = effectiveWindow(request.query, request.page, request.pageSize)
    const offset = request.offset ?? 0
    const firstIndex = request.query.skip + request.page * request.pageSize + offset
    if (window === null || offset >= window.limit) {
      return { documents: toIpc([]), firstIndex, hasMore: false, durationMs: 0 }
    }
    // One extra document tells whether a next page exists (unless the user limit ends here).
    const probe = window.endsAtUserLimit ? 0 : 1
    return this.run(request, async (collection, common) => {
      const started = performance.now()
      const cursor = collection.find(parsed.filter, {
        ...common,
        ...PRESERVE_TYPES,
        projection: parsed.projection,
        sort: parsed.sort,
        skip: firstIndex,
        limit: window.limit - offset + probe
      })
      if (request.maxBytes !== undefined) {
        const reader = new PageReader(cursor, {
          limit: window.limit - offset,
          probe: probe === 1,
          maxBytes: request.maxBytes
        })
        const group = await this.reads.start(request.operationId, request.connectionId, reader)
        return toResponse(group, firstIndex)
      }
      try {
        const documents = await cursor.toArray()
        const hasMore = documents.length > window.limit - offset
        if (hasMore) documents.length = window.limit - offset
        return {
          documents: toIpc(documents),
          firstIndex,
          hasMore,
          durationMs: Math.round(performance.now() - started)
        }
      } finally {
        await cursor.close().catch(() => undefined)
      }
    })
  }

  /** The next group of a page read with `maxBytes`. */
  async findNext({ operationId, connectionId }: NextGroupRequest): Promise<FindResponse> {
    const operation = this.running.get(operationId)
    try {
      return toResponse(await this.reads.next(operationId, connectionId), 0)
    } catch (error) {
      throw toQueryError(error, operation?.controller.signal.aborted)
    } finally {
      if (!this.reads.has(operationId)) this.running.delete(operationId)
    }
  }

  /** countDocuments honouring the user's skip/limit. */
  async count(request: CountRequest): Promise<CountResponse> {
    const { filter } = parseQuery(request.query)
    return this.run(request, async (collection, common) => {
      const started = performance.now()
      const count = await collection.countDocuments(filter, {
        ...common,
        ...(request.query.skip > 0 ? { skip: request.query.skip } : {}),
        ...(request.query.limit > 0 ? { limit: request.query.limit } : {})
      })
      return { count, durationMs: Math.round(performance.now() - started) }
    })
  }

  /**
   * explain of the find as typed (user skip/limit, no paging), `executionStats` unless the
   * request asks for `allPlansExecution`; with the visual plan built from it.
   */
  async explain(request: ExplainRequest): Promise<ExplainResponse> {
    const parsed = parseQuery(request.query)
    return this.run(request, async (collection, common) => {
      const cursor = collection.find(parsed.filter, {
        ...common,
        projection: parsed.projection,
        sort: parsed.sort,
        ...(request.query.skip > 0 ? { skip: request.query.skip } : {}),
        ...(request.query.limit > 0 ? { limit: request.query.limit } : {})
      })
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
   * Stops a running operation: aborts it on the client (the promise rejects with
   * `errors:query.cancelled`) and kills it on the server with `killOp`, found in `$currentOp`
   * by its comment. Resolves even when the operation already finished or the user lacks the
   * privileges to kill it.
   */
  async cancel(operationId: string): Promise<void> {
    const operation = this.running.get(operationId)
    if (!operation) return
    operation.controller.abort(new Error('Operation cancelled'))
    await this.reads.close(operationId)
    if (this.running.get(operationId) === operation) this.running.delete(operationId)
    await this.killServerOperations(operation)
  }

  /** Cancels every running operation, or only those of one connection (access revoked). */
  async cancelAll(connectionId?: string): Promise<void> {
    const ids = [...this.running.entries()]
      .filter(
        ([, operation]) => connectionId === undefined || operation.connectionId === connectionId
      )
      .map(([id]) => id)
    await Promise.all(ids.map((id) => this.cancel(id)))
  }

  /** Ids of the operations in progress (for diagnostics and tests). */
  runningOperations(): string[] {
    return [...this.running.keys()]
  }

  private async run<T>(
    request: CollectionRef & QueryOptions,
    operation: (collection: Collection, common: CommonOptions) => Promise<T>
  ): Promise<T> {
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
    try {
      const collection = client.db(request.database).collection(request.collection)
      return await operation(collection, {
        ...(maxTimeMS > 0 ? { maxTimeMS } : {}),
        comment: entry.comment,
        readPreference: request.readPreference ?? config.readPreference,
        signal: controller.signal
      })
    } catch (error) {
      throw toQueryError(error, controller.signal.aborted)
    } finally {
      if (this.running.get(request.operationId) === entry && !this.reads.has(request.operationId)) {
        this.running.delete(request.operationId)
      }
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
    await killCommentedOperations(client, operation.comment)
  }
}
