import type { Document } from 'mongodb'
import { toIpc } from '@shared/bson-serialize'
import type {
  CollectionInfo,
  CollectionRef,
  CollectionType,
  DatabaseContents,
  DatabaseInfo,
  IndexInfo
} from '@shared/types/explorer'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { isServerErrorCode, toQueryError } from '../query/mongo-errors'

const UNAUTHORIZED = 13
const NAMESPACE_NOT_FOUND = 26
const COMMAND_NOT_SUPPORTED_ON_VIEW = 166

const collator = new Intl.Collator('en', { numeric: true })
const byName = (a: { name: string }, b: { name: string }): number =>
  collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)

function collectionType(type: unknown): CollectionType {
  return type === 'view' || type === 'timeseries' ? type : 'collection'
}

const toNumber = bsonToNumber

/** Lists databases, collections and indexes for the side tree (§2, §14). */
export class ExplorerService {
  constructor(private readonly provider: ClientProvider) {}

  /**
   * All databases, sorted by name. Users without the `listDatabases` privilege get the
   * databases they have privileges on (`nameOnly` + `authorizedDatabases`).
   */
  async listDatabases(connectionId: string): Promise<DatabaseInfo[]> {
    const admin = this.provider.getClient(connectionId).db('admin').admin()
    try {
      let databases: DatabaseInfo[]
      try {
        const result = await admin.listDatabases()
        databases = result.databases.map((db) => {
          const info: DatabaseInfo = { name: db.name }
          const size = toNumber(db.sizeOnDisk)
          if (size !== undefined) info.sizeOnDisk = size
          if (typeof db.empty === 'boolean') info.empty = db.empty
          return info
        })
      } catch (error) {
        if (!isServerErrorCode(error, UNAUTHORIZED)) throw error
        const result = await admin.listDatabases({ nameOnly: true, authorizedDatabases: true })
        databases = result.databases.map((db) => ({ name: db.name }))
      }
      return databases.sort(byName)
    } catch (error) {
      throw toQueryError(error)
    }
  }

  /**
   * Splits the collections of a database into regular collections/views, GridFS buckets
   * (`<b>.files` + `<b>.chunks` pairs) and `system.*` collections.
   */
  async databaseContents(connectionId: string, database: string): Promise<DatabaseContents> {
    const db = this.provider.getClient(connectionId).db(database)
    try {
      const listed = await db
        .listCollections({}, { nameOnly: true, authorizedCollections: true })
        .toArray()
      const infos: CollectionInfo[] = listed.map((c) => ({
        name: c.name,
        type: collectionType(c.type)
      }))

      if (infos.some((c) => c.type === 'view')) {
        const viewOn = await this.viewSources(connectionId, database)
        for (const info of infos) {
          const source = viewOn.get(info.name)
          if (info.type === 'view' && source !== undefined) info.viewOn = source
        }
      }

      const system: CollectionInfo[] = []
      const regular: CollectionInfo[] = []
      for (const info of infos) (info.name.startsWith('system.') ? system : regular).push(info)

      const plainNames = new Set(regular.filter((c) => c.type === 'collection').map((c) => c.name))
      const buckets: string[] = []
      for (const name of plainNames) {
        if (!name.endsWith('.files')) continue
        const bucket = name.slice(0, -'.files'.length)
        if (bucket !== '' && plainNames.has(`${bucket}.chunks`)) buckets.push(bucket)
      }
      const bucketCollections = new Set(buckets.flatMap((b) => [`${b}.files`, `${b}.chunks`]))

      return {
        collections: regular.filter((c) => !bucketCollections.has(c.name)).sort(byName),
        gridFsBuckets: buckets.sort((a, b) => byName({ name: a }, { name: b })),
        system: system.sort(byName)
      }
    } catch (error) {
      throw toQueryError(error)
    }
  }

  /** Indexes of a collection; empty for views and missing collections. */
  /**
   * Number of documents from the collection's metadata (`estimatedDocumentCount`: no scan,
   * cheap on large collections). Null when the collection does not exist or is a view.
   */
  async estimatedCount(ref: CollectionRef): Promise<number | null> {
    const db = this.provider.getClient(ref.connectionId).db(ref.database)
    try {
      const found = await db
        .listCollections({ name: ref.collection }, { nameOnly: false })
        .toArray()
      const info = found[0] as Document | undefined
      if (!info || info.type === 'view') return null
      return await db.collection(ref.collection).estimatedDocumentCount({ maxTimeMS: 5000 })
    } catch (error) {
      throw toQueryError(error)
    }
  }

  async listIndexes(ref: CollectionRef): Promise<IndexInfo[]> {
    const collection = this.provider
      .getClient(ref.connectionId)
      .db(ref.database)
      .collection(ref.collection)
    let indexes: Document[]
    try {
      indexes = (await collection.listIndexes().toArray()) as Document[]
    } catch (error) {
      if (isServerErrorCode(error, NAMESPACE_NOT_FOUND, COMMAND_NOT_SUPPORTED_ON_VIEW)) return []
      throw toQueryError(error)
    }
    return indexes.map((index) => {
      const info: IndexInfo = {
        name: String(index.name),
        key: toIpc(index.key ?? {}),
        unique: index.unique === true,
        sparse: index.sparse === true,
        hidden: index.hidden === true
      }
      const ttl = toNumber(index.expireAfterSeconds)
      if (ttl !== undefined) info.expireAfterSeconds = ttl
      if (index.partialFilterExpression !== undefined) {
        info.partialFilterExpression = toIpc(index.partialFilterExpression)
      }
      return info
    })
  }

  /** viewOn of each view; empty when the user may not read full collection info. */
  private async viewSources(connectionId: string, database: string): Promise<Map<string, string>> {
    const sources = new Map<string, string>()
    try {
      const views = await this.provider
        .getClient(connectionId)
        .db(database)
        .listCollections({ type: 'view' }, { nameOnly: false, authorizedCollections: true })
        .toArray()
      for (const view of views) {
        const viewOn = (view as { options?: { viewOn?: unknown } }).options?.viewOn
        if (typeof viewOn === 'string') sources.set(view.name, viewOn)
      }
    } catch {
      // Without the privilege the views are still listed, only without their source.
    }
    return sources
  }
}
