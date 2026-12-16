/**
 * What an export reads: one cursor factory per namespace (collections with an optional
 * query), an aggregation pipeline, or documents given by the renderer. Query texts and
 * stages are parsed again here with the shared parsers (never evaluated).
 */
import type {
  AbstractCursor,
  CollationOptions,
  Collection,
  Document,
  MongoClient,
  ReadPreferenceMode
} from 'mongodb'
import { fromIpc } from '@shared/bson-serialize'
import { AGGREGATION_ERROR_CODES } from '@shared/aggregation/error-codes'
import { isWriteOperator } from '@shared/aggregation/operators'
import { parseAggregationOptions } from '@shared/aggregation/options'
import { parsePipeline } from '@shared/aggregation/pipeline'
import { parseShellField, type ShellFieldKind } from '@shared/query/parse-shell'
import {
  MAX_EXPORT_DOCUMENTS,
  type ExportSource,
  type Namespace
} from '@shared/types/import-export'
import type { QueryText } from '@shared/types/query'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import { isPlainDocument } from './csv-values'

/** Read options that keep every BSON type (as the query service reads documents). */
export const PRESERVE_TYPES = {
  promoteValues: false,
  promoteLongs: false,
  bsonRegExp: true
} as const
const BATCH_SIZE = 1000
/** A count that takes longer is given up (the progress has no total then). */
const COUNT_TIME_LIMIT_MS = 5000

export interface ExportUnit {
  namespace: Namespace
  /** Opens the documents; the caller closes the cursor (if any) when done. */
  open(): { documents: AsyncIterable<Document>; close(): Promise<void> }
  /** Expected number of documents, when cheap to know; undefined otherwise. */
  count(): Promise<number | undefined>
  /** Indexes and options for the BSON metadata file; null for given documents. */
  metadata(): Promise<Document | null>
  /** Opens the first `limit` documents only (preview). */
  head(limit: number): { documents: AsyncIterable<Document>; close(): Promise<void> }
}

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

function nonEmpty(document: Document): Document | undefined {
  return Object.keys(document).length > 0 ? document : undefined
}

function cursorSource(cursor: AbstractCursor<Document>): {
  documents: AsyncIterable<Document>
  close(): Promise<void>
} {
  return { documents: cursor, close: () => cursor.close().catch(() => undefined) }
}

/** Indexes and options of a collection, as `mongodump` writes them. */
async function collectionMetadata(client: MongoClient, namespace: Namespace): Promise<Document> {
  const db = client.db(namespace.database)
  const [info] = await db
    .listCollections({ name: namespace.collection }, { nameOnly: false })
    .toArray()
  const type = (info as Document | undefined)?.['type'] === 'view' ? 'view' : 'collection'
  const options = ((info as Document | undefined)?.['options'] as Document | undefined) ?? {}
  const uuid: unknown = ((info as Document | undefined)?.['info'] as Document | undefined)?.['uuid']
  const indexes =
    type === 'view'
      ? []
      : await db
          .collection(namespace.collection)
          .listIndexes(PRESERVE_TYPES)
          .toArray()
          .catch(() => [])
  return {
    indexes,
    ...(uuid !== undefined && typeof uuid === 'object' && uuid !== null && 'toHexString' in uuid
      ? { uuid: (uuid as { toHexString(dashes: boolean): string }).toHexString(false) }
      : {}),
    collectionName: namespace.collection,
    type,
    options
  }
}

interface ReadContext {
  client: MongoClient
  readPreference: ReadPreferenceMode
}

function collectionUnit(
  context: ReadContext,
  namespace: Namespace,
  query: QueryText | undefined
): ExportUnit {
  const filter = query ? parseField(query.filter, 'filter') : {}
  const projection = query ? nonEmpty(parseField(query.projection, 'projection')) : undefined
  const sort = query ? nonEmpty(parseField(query.sort, 'sort')) : undefined
  const skip = query?.skip ?? 0
  const limit = query?.limit ?? 0
  const collection = (): Collection =>
    context.client.db(namespace.database).collection(namespace.collection)
  const find = (headLimit?: number): AbstractCursor<Document> =>
    collection().find(filter, {
      ...PRESERVE_TYPES,
      readPreference: context.readPreference,
      batchSize: BATCH_SIZE,
      ...(projection ? { projection } : {}),
      ...(sort ? { sort } : {}),
      ...(skip > 0 ? { skip } : {}),
      ...(headLimit !== undefined
        ? { limit: limit > 0 ? Math.min(limit, headLimit) : headLimit }
        : limit > 0
          ? { limit }
          : {})
    })
  return {
    namespace,
    open: () => cursorSource(find()),
    head: (n) => cursorSource(find(n)),
    async count() {
      try {
        if (Object.keys(filter).length === 0 && skip === 0) {
          const estimate = await collection().estimatedDocumentCount({
            readPreference: context.readPreference
          })
          return limit > 0 ? Math.min(limit, estimate) : estimate
        }
        return await collection().countDocuments(filter, {
          readPreference: context.readPreference,
          maxTimeMS: COUNT_TIME_LIMIT_MS,
          ...(skip > 0 ? { skip } : {}),
          ...(limit > 0 ? { limit } : {})
        })
      } catch {
        return undefined
      }
    },
    metadata: () => collectionMetadata(context.client, namespace)
  }
}

function aggregationUnit(
  context: ReadContext,
  source: Extract<ExportSource, { kind: 'aggregation' }>
): ExportUnit {
  if (source.stages.some((stage) => isWriteOperator(stage.operator))) {
    throw new IpcRequestError(
      AGGREGATION_ERROR_CODES.writeNotAllowed,
      '$out and $merge cannot be exported'
    )
  }
  const parsed = parsePipeline(source.stages)
  if (!parsed.ok) throw new IpcRequestError(parsed.error.code, `Invalid stage ${parsed.index + 1}`)
  const options = parseAggregationOptions(source.options)
  if (!options.ok) {
    throw new IpcRequestError(
      AGGREGATION_ERROR_CODES.invalidOptions,
      `Invalid option ${options.field}`
    )
  }
  const namespace = { database: source.database, collection: source.collection }
  const aggregate = (stages: Document[]): AbstractCursor<Document> =>
    context.client
      .db(source.database)
      .collection(source.collection)
      .aggregate(stages, {
        ...PRESERVE_TYPES,
        readPreference: context.readPreference,
        batchSize: BATCH_SIZE,
        allowDiskUse: options.value.allowDiskUse,
        ...(options.value.collation
          ? { collation: options.value.collation as unknown as CollationOptions }
          : {}),
        ...(options.value.hint !== undefined ? { hint: options.value.hint } : {}),
        ...(options.value.let ? { let: options.value.let } : {})
      })
  return {
    namespace,
    open: () => cursorSource(aggregate(parsed.pipeline)),
    head: (n) => cursorSource(aggregate([...parsed.pipeline, { $limit: n }])),
    count: () => Promise.resolve(undefined),
    metadata: () => Promise.resolve(null)
  }
}

function documentsUnit(source: Extract<ExportSource, { kind: 'documents' }>): ExportUnit {
  let documents: unknown
  try {
    documents = fromIpc(source.documents)
  } catch {
    throw invalidRequest('documents must be canonical EJSON')
  }
  if (!Array.isArray(documents) || documents.length > MAX_EXPORT_DOCUMENTS) {
    throw invalidRequest(`documents must be an array of at most ${MAX_EXPORT_DOCUMENTS}`)
  }
  // Shell results may hold scalars: they are exported as `{ value: … }`.
  const list = (documents as unknown[]).map((value) => (isPlainDocument(value) ? value : { value }))
  const iterate = (
    items: Document[]
  ): { documents: AsyncIterable<Document>; close(): Promise<void> } => ({
    documents: (async function* () {
      await Promise.resolve()
      yield* items
    })(),
    close: () => Promise.resolve()
  })
  return {
    namespace: { database: source.database, collection: source.collection },
    open: () => iterate(list),
    head: (n) => iterate(list.slice(0, n)),
    count: () => Promise.resolve(list.length),
    metadata: () => Promise.resolve(null)
  }
}

/** The units of an export, in order. */
export function exportUnits(
  client: MongoClient,
  source: ExportSource,
  readPreference: ReadPreferenceMode
): ExportUnit[] {
  const context = { client, readPreference }
  switch (source.kind) {
    case 'namespaces':
      if (source.query && source.namespaces.length !== 1) {
        throw invalidRequest('A query applies to exactly one collection')
      }
      return source.namespaces.map((namespace) => collectionUnit(context, namespace, source.query))
    case 'aggregation':
      return [aggregationUnit(context, source)]
    case 'documents':
      return [documentsUnit(source)]
  }
}
