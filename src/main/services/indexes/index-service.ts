import { MongoServerError, type Collection, type Document } from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import type { CollectionRef } from '@shared/types/explorer'
import {
  ID_INDEX_NAME,
  INDEX_ERROR_CODES,
  MAX_EXPIRE_AFTER_SECONDS,
  type CancelIndexBuildRequest,
  type CreateIndexRequest,
  type CreateIndexResponse,
  type DropIndexRequest,
  type IndexBuild,
  type IndexDetails,
  type IndexUsage,
  type ListIndexDetailsResponse,
  type SetIndexHiddenRequest
} from '@shared/types/indexes'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { isServerErrorCode, toQueryError } from '../query/mongo-errors'

const INDEX_NOT_FOUND = 27
const NAMESPACE_NOT_FOUND = 26
const INDEX_OPTIONS_CONFLICT = 85
const INDEX_KEY_SPECS_CONFLICT = 86
const DUPLICATE_KEY = 11000
const COMMAND_NOT_SUPPORTED_ON_VIEW = 166

/** Keeps the BSON types of index specifications (an Int32 key stays an Int32). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

export interface IndexServiceOptions {
  /**
   * Whether the connection asks for typed confirmation before destructive operations
   * (`appearance.typedConfirmation`). Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

function isDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** Decodes a canonical EJSON document payload, keeping every BSON type. */
function decodeDocument(payload: EjsonPayload, what: string): Document {
  let value: unknown
  try {
    value = fromIpc(payload)
  } catch {
    throw invalidRequest(`${what} is not valid canonical Extended JSON`)
  }
  if (!isDocument(value)) throw invalidRequest(`${what} must be a document`)
  return value
}

/**
 * A missing collection or a view. With `promoteValues: false` the reply's `code` may be an
 * Int32 wrapper, so the code name is checked too.
 */
function isMissingOrView(error: unknown): boolean {
  if (!(error instanceof MongoServerError)) return false
  if (error.codeName === 'NamespaceNotFound' || error.codeName === 'CommandNotSupportedOnView') {
    return true
  }
  const code = bsonToNumber(error.code)
  return code === NAMESPACE_NOT_FOUND || code === COMMAND_NOT_SUPPORTED_ON_VIEW
}

function serverMessage(error: MongoServerError): string {
  return error.errmsg ?? error.message
}

/** One `createIndexes` operation of `$currentOp` (the build coordinator or the client's). */
interface BuildOp {
  opid: unknown
  coordinator: boolean
  names: string[]
  keys: Document[]
  progress?: { done: number; total: number }
  secondsRunning?: number
}

/** The index names and keys of a `createIndexes` command, or null for any other operation. */
function buildOpOf(op: Document): BuildOp | null {
  const command = op.command as Document | undefined
  if (!command || command.createIndexes === undefined || !Array.isArray(command.indexes)) {
    return null
  }
  const specs = (command.indexes as unknown[]).filter(isDocument)
  const names = specs
    .map((spec): unknown => spec.name)
    .filter((name): name is string => typeof name === 'string')
  if (names.length === 0 || names.length !== specs.length) return null
  const build: BuildOp = {
    opid: op.opid,
    coordinator: typeof op.desc === 'string' && op.desc.startsWith('IndexBuildsCoordinator'),
    names,
    keys: specs.map((spec) => (isDocument(spec.key) ? spec.key : {}))
  }
  const progress = op.progress as { done?: unknown; total?: unknown } | undefined
  const done = bsonToNumber(progress?.done)
  const total = bsonToNumber(progress?.total)
  if (done !== undefined && total !== undefined && total > 0) build.progress = { done, total }
  const seconds = bsonToNumber(op.secs_running)
  if (seconds !== undefined) build.secondsRunning = seconds
  return build
}

const sameNames = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join('\0') === [...b].sort().join('\0')

function isoDate(value: unknown): string | undefined {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : undefined
}

/**
 * Lists, creates, drops and hides indexes (features/indexes.md, PROJECT.md §14). Keys,
 * partial filters and specifications are canonical EJSON in both directions. Confirmations
 * happen in the UI; this service additionally enforces the typed confirmation of drop when
 * the connection asks for it.
 */
export class IndexService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: IndexServiceOptions = {}
  ) {}

  /**
   * Indexes with their options, size (`$collStats`) and usage (`$indexStats`). A view or a
   * missing collection has no indexes. Size and usage are optional: without the privileges
   * the list is still returned, with `sizeAvailable` / `usageAvailable` false.
   */
  async list(ref: CollectionRef): Promise<ListIndexDetailsResponse> {
    const collection = this.collection(ref)
    let specs: Document[]
    try {
      specs = (await collection.listIndexes(PRESERVE_TYPES).toArray()) as Document[]
    } catch (error) {
      if (isMissingOrView(error)) {
        return {
          indexes: [],
          usageAvailable: false,
          sizeAvailable: false,
          builds: [],
          buildsAvailable: false
        }
      }
      throw toQueryError(error)
    }
    const [usage, sizes, buildOps] = await Promise.all([
      this.usage(collection),
      this.sizes(collection),
      this.buildOps(ref)
    ])
    const builds = buildOps === null ? [] : toBuilds(buildOps)
    const buildingNames = new Set(builds.flatMap((build) => build.indexes))
    const indexes = specs.map((spec) => {
      const name = String(spec.name)
      const details: IndexDetails = {
        name,
        key: toIpc(spec.key ?? {}),
        unique: spec.unique === true,
        sparse: spec.sparse === true,
        hidden: spec.hidden === true,
        spec: toIpc(spec)
      }
      const ttl = bsonToNumber(spec.expireAfterSeconds)
      if (ttl !== undefined) details.expireAfterSeconds = ttl
      if (spec.partialFilterExpression !== undefined) {
        details.partialFilterExpression = toIpc(spec.partialFilterExpression)
      }
      const size = sizes?.sizes.get(name)
      if (size !== undefined) details.size = size
      const used = usage?.get(name)
      if (used?.usage) details.usage = used.usage
      if (
        used?.building === true ||
        sizes?.building.has(name) === true ||
        buildingNames.has(name)
      ) {
        details.building = true
      }
      return details
    })
    return {
      indexes,
      usageAvailable: usage !== null,
      sizeAvailable: sizes !== null,
      builds,
      buildsAvailable: buildOps !== null
    }
  }

  /**
   * Cancels an index build in progress: `killOp` of the build coordinator (or, on servers
   * without one, of the `createIndexes` command), after the typed confirmation when the
   * connection asks for it. The operation is looked up again by its index names, so a build
   * that ended meanwhile is reported (`buildNotFound`) and its indexes are never dropped.
   */
  async cancelBuild(request: CancelIndexBuildRequest): Promise<void> {
    if (request.indexes.includes(ID_INDEX_NAME)) {
      throw new IpcRequestError(INDEX_ERROR_CODES.idIndex, 'The _id index is never built')
    }
    if (await this.typedConfirmationRequired(request.connectionId)) {
      if (request.confirmName !== request.collection) {
        throw new IpcRequestError(
          INDEX_ERROR_CODES.confirmationRequired,
          'The collection name must be typed to confirm'
        )
      }
    }
    const ops = await this.buildOps(request)
    if (ops === null) {
      throw new IpcRequestError(
        INDEX_ERROR_CODES.buildNotFound,
        'The operations in progress could not be read'
      )
    }
    const matching = ops.filter((op) => sameNames(op.names, request.indexes))
    const target = matching.find((op) => op.coordinator) ?? matching[0]
    if (!target) {
      throw new IpcRequestError(
        INDEX_ERROR_CODES.buildNotFound,
        'No build in progress for these indexes'
      )
    }
    try {
      await this.provider
        .getClient(request.connectionId)
        .db('admin')
        .command({ killOp: 1, op: target.opid })
    } catch (error) {
      throw toQueryError(error)
    }
  }

  /** `createIndex(keys, options)`; returns the index name. */
  async create(request: CreateIndexRequest): Promise<CreateIndexResponse> {
    const keys = decodeDocument(request.keys, 'keys')
    if (Object.keys(keys).length === 0) throw invalidRequest('keys must not be empty')
    const options: Document = {}
    const { name, unique, sparse, hidden, expireAfterSeconds, partialFilterExpression } =
      request.options
    if (name !== undefined) options.name = name
    if (unique === true) options.unique = true
    if (sparse === true) options.sparse = true
    if (hidden === true) options.hidden = true
    if (expireAfterSeconds !== undefined) {
      if (
        !Number.isInteger(expireAfterSeconds) ||
        expireAfterSeconds < 0 ||
        expireAfterSeconds > MAX_EXPIRE_AFTER_SECONDS
      ) {
        throw invalidRequest(
          `expireAfterSeconds must be an integer 0 to ${MAX_EXPIRE_AFTER_SECONDS}`
        )
      }
      options.expireAfterSeconds = expireAfterSeconds
    }
    if (partialFilterExpression !== undefined) {
      options.partialFilterExpression = decodeDocument(
        partialFilterExpression,
        'partialFilterExpression'
      )
    }
    const { collation, weights, defaultLanguage, wildcardProjection } = request.options
    if (collation !== undefined) options.collation = decodeDocument(collation, 'collation')
    if (weights !== undefined) options.weights = decodeDocument(weights, 'weights')
    if (defaultLanguage !== undefined) options.default_language = defaultLanguage
    if (wildcardProjection !== undefined) {
      options.wildcardProjection = decodeDocument(wildcardProjection, 'wildcardProjection')
    }
    try {
      const created = await this.collection(request).createIndex(keys, options)
      return { name: created }
    } catch (error) {
      if (error instanceof MongoServerError) {
        if (isServerErrorCode(error, INDEX_OPTIONS_CONFLICT, INDEX_KEY_SPECS_CONFLICT)) {
          throw new IpcRequestError(INDEX_ERROR_CODES.conflict, serverMessage(error))
        }
        if (isServerErrorCode(error, DUPLICATE_KEY)) {
          throw new IpcRequestError(INDEX_ERROR_CODES.buildFailed, serverMessage(error))
        }
      }
      throw toQueryError(error)
    }
  }

  /** `dropIndex(name)`, after the typed confirmation when the connection asks for it. */
  async drop(request: DropIndexRequest): Promise<void> {
    if (request.name === ID_INDEX_NAME) {
      throw new IpcRequestError(INDEX_ERROR_CODES.idIndex, 'The _id index cannot be dropped')
    }
    if (await this.typedConfirmationRequired(request.connectionId)) {
      if (request.confirmName !== request.collection) {
        throw new IpcRequestError(
          INDEX_ERROR_CODES.confirmationRequired,
          'The collection name must be typed to confirm'
        )
      }
    }
    try {
      await this.collection(request).dropIndex(request.name)
    } catch (error) {
      throw this.writeError(error)
    }
  }

  /** Hides or unhides an index (`collMod`, MongoDB 4.4+). */
  async setHidden(request: SetIndexHiddenRequest): Promise<void> {
    if (request.name === ID_INDEX_NAME) {
      throw new IpcRequestError(INDEX_ERROR_CODES.idIndex, 'The _id index cannot be hidden')
    }
    const db = this.provider.getClient(request.connectionId).db(request.database)
    try {
      await db.command({
        collMod: request.collection,
        index: { name: request.name, hidden: request.hidden }
      })
    } catch (error) {
      throw this.writeError(error)
    }
  }

  /**
   * `createIndexes` operations in progress on the collection (`$currentOp`), or null when
   * they cannot be read. Other users' operations need the `inprog` privilege: without it,
   * only the user's own operations are listed.
   */
  private async buildOps(ref: CollectionRef): Promise<BuildOp[] | null> {
    const admin = this.provider.getClient(ref.connectionId).db('admin')
    const read = (allUsers: boolean): Promise<Document[]> =>
      admin
        .aggregate([
          { $currentOp: { allUsers, idleConnections: false } },
          {
            $match: {
              ns: `${ref.database}.${ref.collection}`,
              'command.createIndexes': { $exists: true }
            }
          }
        ])
        .toArray()
    let ops: Document[]
    try {
      ops = await read(true)
    } catch {
      try {
        ops = await read(false)
      } catch {
        return null
      }
    }
    return ops.map(buildOpOf).filter((op): op is BuildOp => op !== null)
  }

  /** Usage per index name, or null when `$indexStats` is not available. */
  private async usage(
    collection: Collection
  ): Promise<Map<string, { usage?: IndexUsage; building: boolean }> | null> {
    let stats: Document[]
    try {
      stats = await collection.aggregate([{ $indexStats: {} }]).toArray()
    } catch {
      return null
    }
    const byName = new Map<string, { usage?: IndexUsage; building: boolean }>()
    for (const stat of stats) {
      if (typeof stat.name !== 'string') continue
      const entry = byName.get(stat.name) ?? { building: false }
      if (stat.building === true) entry.building = true
      const accesses = stat.accesses as { ops?: unknown; since?: unknown } | undefined
      const ops = bsonToNumber(accesses?.ops)
      const since = isoDate(accesses?.since)
      if (ops !== undefined && since !== undefined) {
        // Replica set members / shards each answer for themselves: sum, earliest start.
        entry.usage = entry.usage
          ? {
              ops: entry.usage.ops + ops,
              since: since < entry.usage.since ? since : entry.usage.since
            }
          : { ops, since }
      }
      byName.set(stat.name, entry)
    }
    return byName
  }

  /** Index sizes (summed over shards) and names being built, or null without `$collStats`. */
  private async sizes(
    collection: Collection
  ): Promise<{ sizes: Map<string, number>; building: Set<string> } | null> {
    let stats: Document[]
    try {
      stats = await collection.aggregate([{ $collStats: { storageStats: {} } }]).toArray()
    } catch {
      return null
    }
    const sizes = new Map<string, number>()
    const building = new Set<string>()
    for (const stat of stats) {
      const storage = stat.storageStats as
        { indexSizes?: Record<string, unknown>; indexBuilds?: unknown } | undefined
      for (const [name, value] of Object.entries(storage?.indexSizes ?? {})) {
        const size = bsonToNumber(value)
        if (size !== undefined) sizes.set(name, (sizes.get(name) ?? 0) + size)
      }
      if (Array.isArray(storage?.indexBuilds)) {
        for (const name of storage.indexBuilds) if (typeof name === 'string') building.add(name)
      }
    }
    return { sizes, building }
  }

  private writeError(error: unknown): unknown {
    if (isServerErrorCode(error, INDEX_NOT_FOUND) && error instanceof MongoServerError) {
      return new IpcRequestError(INDEX_ERROR_CODES.notFound, serverMessage(error))
    }
    return toQueryError(error)
  }

  private async typedConfirmationRequired(connectionId: string): Promise<boolean> {
    if (this.options.typedConfirmationRequired) {
      return this.options.typedConfirmationRequired(connectionId)
    }
    return this.provider.getConfig(connectionId).appearance.typedConfirmation
  }

  private collection(ref: CollectionRef): Collection {
    return this.provider.getClient(ref.connectionId).db(ref.database).collection(ref.collection)
  }
}

/**
 * One entry per build: the coordinator and the client's command describe the same build
 * (same index names); the coordinator's progress is preferred.
 */
function toBuilds(ops: readonly BuildOp[]): IndexBuild[] {
  const builds: { op: BuildOp; build: IndexBuild }[] = []
  for (const op of [...ops].sort((a, b) => Number(b.coordinator) - Number(a.coordinator))) {
    const existing = builds.find((entry) => sameNames(entry.op.names, op.names))
    if (existing) {
      if (existing.build.progress === undefined && op.progress) {
        existing.build.progress = op.progress
      }
      if (existing.build.secondsRunning === undefined && op.secondsRunning !== undefined) {
        existing.build.secondsRunning = op.secondsRunning
      }
      continue
    }
    const build: IndexBuild = { indexes: [...op.names], keys: op.keys.map((key) => toIpc(key)) }
    if (op.progress) build.progress = op.progress
    if (op.secondsRunning !== undefined) build.secondsRunning = op.secondsRunning
    builds.push({ op, build })
  }
  return builds.map((entry) => entry.build)
}
