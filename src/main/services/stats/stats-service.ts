import type { Db, Document } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import type { DatabaseRef } from '@shared/ipc-contract'
import type { CollectionRef, CollectionType } from '@shared/types/explorer'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import {
  MAX_STATS_COLLECTIONS,
  type CollectionOptionsSummary,
  type CollectionStats,
  type CollectionStatsRow,
  type CollectionStorage,
  type CompressionInfo,
  type DatabaseStats,
  type DatabaseSummary,
  type IndexSize,
  type StatsSectionError,
  type StorageNumbers
} from '@shared/types/stats'
import { IpcRequestError } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { isConnectionLostError, toQueryError } from '../query/mongo-errors'

/** Time limit of each metadata command. */
export const STATS_MAX_TIME_MS = 10_000
/** `$collStats` commands run at the same time for a database view. */
export const STATS_CONCURRENCY = 6

const COMMENT = 'mongrove:stats'

const collator = new Intl.Collator('en', { numeric: true })

function collectionType(type: unknown): CollectionType {
  return type === 'view' || type === 'timeseries' ? type : 'collection'
}

const num = (value: unknown): number => bsonToNumber(value) ?? 0

/**
 * A section error from a failed command. Lost connections are not a section problem: they
 * fail the whole view (thrown again).
 */
function sectionError(error: unknown): StatsSectionError {
  if (isConnectionLostError(error)) throw toQueryError(error)
  const mapped = toQueryError(error)
  if (mapped instanceof IpcRequestError) return { code: mapped.code, message: mapped.message }
  return {
    code: QUERY_ERROR_CODES.server,
    message: error instanceof Error ? error.message : String(error)
  }
}

/** Runs `task` on every item, at most `limit` at a time, keeping the order of the results. */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await task(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** `block_compressor=snappy` in a WiredTiger creation string. */
export function compressorOf(creationString: unknown): string | undefined {
  if (typeof creationString !== 'string') return undefined
  const match = /(?:^|,)block_compressor=([^,]*)/.exec(creationString)
  return match ? (match[1] ?? '') : undefined
}

interface CollStatsTotals extends StorageNumbers {
  capped: boolean
  maxSize?: number
  max?: number
  shards: number
  indexSizes: Map<string, number>
  compressor?: string
  hasWiredTiger: boolean
}

/** Sums the storage statistics of every `$collStats` answer (one per shard). */
export function sumStorageStats(answers: readonly Document[]): CollStatsTotals {
  const totals: CollStatsTotals = {
    count: 0,
    size: 0,
    storageSize: 0,
    avgObjSize: 0,
    nindexes: 0,
    totalIndexSize: 0,
    capped: false,
    shards: answers.length,
    indexSizes: new Map(),
    hasWiredTiger: false
  }
  let free: number | undefined
  for (const answer of answers) {
    const s = (answer.storageStats ?? {}) as Document
    totals.count += num(s.count)
    totals.size += num(s.size)
    totals.storageSize += num(s.storageSize)
    totals.totalIndexSize += num(s.totalIndexSize)
    totals.nindexes = Math.max(totals.nindexes, num(s.nindexes))
    const freeStorage = bsonToNumber(s.freeStorageSize)
    if (freeStorage !== undefined) free = (free ?? 0) + freeStorage
    if (s.capped === true) totals.capped = true
    const maxSize = bsonToNumber(s.maxSize)
    if (maxSize !== undefined) totals.maxSize = (totals.maxSize ?? 0) + maxSize
    const max = bsonToNumber(s.max)
    if (max !== undefined && max > 0) totals.max = max
    for (const [name, value] of Object.entries((s.indexSizes ?? {}) as Document)) {
      const size = bsonToNumber(value)
      if (size !== undefined) totals.indexSizes.set(name, (totals.indexSizes.get(name) ?? 0) + size)
    }
    const wiredTiger = s.wiredTiger as Document | undefined
    if (wiredTiger && typeof wiredTiger === 'object') {
      totals.hasWiredTiger = true
      totals.compressor ??= compressorOf(wiredTiger.creationString)
    }
  }
  if (free !== undefined) totals.freeStorageSize = free
  totals.avgObjSize = totals.count > 0 ? totals.size / totals.count : 0
  return totals
}

function storageNumbers(totals: CollStatsTotals): StorageNumbers {
  const numbers: StorageNumbers = {
    count: totals.count,
    size: totals.size,
    storageSize: totals.storageSize,
    avgObjSize: totals.avgObjSize,
    nindexes: totals.nindexes,
    totalIndexSize: totals.totalIndexSize
  }
  if (totals.freeStorageSize !== undefined) numbers.freeStorageSize = totals.freeStorageSize
  return numbers
}

/** Compression ratio: uncompressed size over the storage actually used. */
export function compressionOf(totals: CollStatsTotals): CompressionInfo | undefined {
  if (!totals.hasWiredTiger) return undefined
  const info: CompressionInfo = {}
  if (totals.compressor !== undefined) info.compressor = totals.compressor
  const used = totals.storageSize - (totals.freeStorageSize ?? 0)
  if (used > 0 && totals.size > 0) info.ratio = totals.size / used
  return info
}

function optionsSummary(info: Document): CollectionOptionsSummary {
  const options = (info.options ?? {}) as Document
  const summary: CollectionOptionsSummary = {}
  if (options.capped === true) {
    summary.capped = true
    const size = bsonToNumber(options.size)
    if (size !== undefined) summary.size = size
    const max = bsonToNumber(options.max)
    if (max !== undefined && max > 0) summary.max = max
  }
  if (typeof options.viewOn === 'string') summary.viewOn = options.viewOn
  if (Array.isArray(options.pipeline)) summary.pipeline = toIpc(options.pipeline)
  if (options.validator && typeof options.validator === 'object') {
    if (Object.keys(options.validator as Document).length > 0) {
      summary.validator = toIpc(options.validator)
    }
  }
  if (typeof options.validationLevel === 'string') summary.validationLevel = options.validationLevel
  if (typeof options.validationAction === 'string') {
    summary.validationAction = options.validationAction
  }
  const ts = options.timeseries as Document | undefined
  if (ts && typeof ts.timeField === 'string') {
    summary.timeseries = { timeField: ts.timeField }
    if (typeof ts.metaField === 'string') summary.timeseries.metaField = ts.metaField
    if (typeof ts.granularity === 'string') summary.timeseries.granularity = ts.granularity
  }
  return summary
}

/**
 * Database and collection statistics (features/database-statistics.md). Metadata commands
 * only (`dbStats`, `$collStats` storage stats, `listCollections`, `listIndexes`), each with a
 * time limit, run when the user opens the view or presses Refresh. A part the user may not
 * read is reported as a section error; the rest is still returned.
 */
export class StatsService {
  constructor(private readonly provider: ClientProvider) {}

  async database(ref: DatabaseRef): Promise<DatabaseStats> {
    const db = this.provider.getClient(ref.connectionId).db(ref.database)
    const [summary, listed] = await Promise.all([
      this.dbStats(db).then(
        (value) => ({ value }),
        (error: unknown) => ({ error: sectionError(error) })
      ),
      db
        .listCollections({}, { nameOnly: true, authorizedCollections: true })
        .toArray()
        .then(
          (value) => ({ value }),
          (error: unknown) => ({ error: sectionError(error) })
        )
    ])
    if ('error' in summary && 'error' in listed) {
      // Nothing at all could be read: the whole view shows the error.
      throw new IpcRequestError(summary.error.code, summary.error.message)
    }
    const result: DatabaseStats = {
      database: ref.database,
      summary: 'value' in summary ? summary.value : null,
      collections: [],
      totalCollections: 0,
      truncated: false,
      fetchedAt: new Date().toISOString()
    }
    if ('error' in summary) result.summaryError = summary.error
    if ('error' in listed) {
      result.collectionsError = listed.error
      return result
    }
    const infos = listed.value
      .map((c) => ({ name: String(c.name), type: collectionType(c.type) }))
      .sort((a, b) => collator.compare(a.name, b.name))
    result.totalCollections = infos.length
    result.truncated = infos.length > MAX_STATS_COLLECTIONS
    const kept = infos.slice(0, MAX_STATS_COLLECTIONS)
    result.collections = await mapLimited(kept, STATS_CONCURRENCY, async (info) => {
      const row: CollectionStatsRow = { name: info.name, type: info.type }
      if (info.type === 'view') return row
      try {
        row.storage = storageNumbers(sumStorageStats(await this.collStats(db, info.name)))
      } catch (error) {
        row.error = sectionError(error)
      }
      return row
    })
    return result
  }

  async collection(ref: CollectionRef): Promise<CollectionStats> {
    const db = this.provider.getClient(ref.connectionId).db(ref.database)
    const result: CollectionStats = {
      database: ref.database,
      collection: ref.collection,
      exists: true,
      type: null,
      fetchedAt: new Date().toISOString()
    }
    try {
      const found = (await db
        .listCollections({ name: ref.collection }, { nameOnly: false })
        .toArray()) as Document[]
      const info = found[0]
      if (!info) return { ...result, exists: false }
      result.type = collectionType(info.type)
      result.options = optionsSummary(info)
    } catch (error) {
      result.optionsError = sectionError(error)
    }
    if (result.type === 'view') return result

    const [storage, indexes] = await Promise.all([
      this.collStats(db, ref.collection).then(
        (answers) => ({ value: sumStorageStats(answers) }),
        (error: unknown) => ({ error: sectionError(error) })
      ),
      db
        .collection(ref.collection)
        .listIndexes({ maxTimeMS: STATS_MAX_TIME_MS, comment: COMMENT })
        .toArray()
        .then(
          (value) => ({ value: value as Document[] }),
          (error: unknown) => ({ error: sectionError(error) })
        )
    ])
    if ('error' in storage && 'error' in indexes && result.optionsError) {
      throw new IpcRequestError(storage.error.code, storage.error.message)
    }
    if ('value' in storage) {
      const totals = storage.value
      const collStorage: CollectionStorage = {
        ...storageNumbers(totals),
        capped: totals.capped,
        shards: totals.shards
      }
      if (totals.maxSize !== undefined) collStorage.maxSize = totals.maxSize
      if (totals.max !== undefined) collStorage.max = totals.max
      const compression = compressionOf(totals)
      if (compression) collStorage.compression = compression
      result.storage = collStorage
    } else {
      result.storageError = storage.error
    }
    if ('value' in indexes) {
      const sizes = 'value' in storage ? storage.value.indexSizes : null
      result.indexes = indexes.value.map((spec) => {
        const index: IndexSize = { name: String(spec.name), key: toIpc(spec.key ?? {}) }
        const size = sizes?.get(index.name)
        if (size !== undefined) index.size = size
        return index
      })
    } else {
      result.indexesError = indexes.error
    }
    return result
  }

  private async dbStats(db: Db): Promise<DatabaseSummary> {
    const stats = await db.command({
      dbStats: 1,
      scale: 1,
      maxTimeMS: STATS_MAX_TIME_MS,
      comment: COMMENT
    })
    const summary: DatabaseSummary = {
      dataSize: num(stats.dataSize),
      storageSize: num(stats.storageSize),
      indexSize: num(stats.indexSize),
      objects: num(stats.objects),
      collections: num(stats.collections),
      views: num(stats.views),
      indexes: num(stats.indexes),
      avgObjSize: num(stats.avgObjSize)
    }
    const total = bsonToNumber(stats.totalSize)
    if (total !== undefined) summary.totalSize = total
    return summary
  }

  private collStats(db: Db, collection: string): Promise<Document[]> {
    return db
      .collection(collection)
      .aggregate([{ $collStats: { storageStats: { scale: 1 } } }], {
        maxTimeMS: STATS_MAX_TIME_MS,
        comment: COMMENT
      })
      .toArray()
  }
}
