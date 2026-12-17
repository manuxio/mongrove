/**
 * The MCP tools (features/mcp-server.md, "Tools"). Each tool checks the caller's effective
 * access and the database scope **before** contacting MongoDB, and returns relaxed EJSON
 * text within the response limit. Write tools also ask for confirmation.
 */
import { calculateObjectSize } from 'bson'
import type { CreateIndexesOptions, Db, Document, MongoClient, ReadPreferenceMode } from 'mongodb'
import { z } from 'zod'
import { isDatabaseExposed } from '@shared/types/mcp'
import { summarizeExplain } from '../query/explain-summary'
import { bsonToNumber } from '../query/bson-number'
import { MCP_MESSAGES, McpToolError } from './errors'
import {
  collectDocuments,
  parseArray,
  parseDocument,
  parseUpdate,
  serializedDocumentsResult,
  toRelaxedJson,
  valueResult
} from './ejson'
import { assertNoServerJavaScript, checkPipeline, isEmptyFilter } from './guards'
import { sanitizeMessage } from './sanitize'
import { SchemaAccumulator } from './schema'
import type { McpAccess, McpConfirmQuestion, McpRuntime } from './types'
import {
  SAMPLE_COUNT,
  countExpiring,
  createIndex,
  createIndexShell,
  deleteDocuments,
  deleteShell,
  insertDocuments,
  insertShell,
  previewFilter,
  updateDocuments,
  updateShell,
  type WritePreview
} from './write-service'
import { formatShellValue } from '@shared/query/shell-format'

/** Read options that keep BSON numeric types (for schemas). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false } as const

/** Documents fetched per round trip by find / aggregate (never the whole result at once). */
const MAX_BATCH_SIZE = 100
/** Most bytes (BSON) of sampled documents `collection_schema` reads before it stops. */
export const MAX_SCHEMA_SAMPLE_BYTES = 16 * 1024 * 1024

/** A JSON value or text (Extended JSON, or shell syntax). */
const jsonObject = z
  .union([z.string(), z.record(z.string(), z.unknown())])
  .describe('Extended JSON object (relaxed or canonical), or its text; shell syntax is accepted')
const jsonArray = z
  .union([z.string(), z.array(z.unknown())])
  .describe('Extended JSON array, or its text; shell syntax is accepted')

const connectionArg = z
  .string()
  .min(1)
  .max(200)
  .describe('Connection id (or exact name) from list_connections')
const databaseArg = z.string().min(1).max(64).describe('Database name')
const collectionArg = z.string().min(1).max(255).describe('Collection name')
const reasonArg = z
  .string()
  .max(500)
  .optional()
  .describe('Why the change is needed; shown to the user in the confirmation')

/** Context of one tool call. */
export interface ToolContext {
  runtime: McpRuntime
  /** Resolves a connection argument (id or exact name) to the caller's access. */
  access(connection: string): McpAccess
  /** The database, after checking it is exposed (before contacting MongoDB). */
  database(access: McpAccess, name: string): Promise<Db>
  client(access: McpAccess): Promise<MongoClient>
  /**
   * Asks for confirmation of a write; throws a denial. `operation` is null when it cannot be
   * shown in full (the write is then refused if it needs a confirmation). `trustable` false
   * means "Trust for 10 minutes" is neither offered nor used.
   */
  confirmWrite(
    tool: string,
    access: McpAccess,
    question: Omit<
      McpConfirmQuestion,
      | 'client'
      | 'tool'
      | 'connectionId'
      | 'connectionName'
      | 'environment'
      | 'color'
      | 'canTrust'
      | 'operation'
    > & { operation: string | null; trustable: boolean }
  ): Promise<void>
  readPreference(access: McpAccess): ReadPreferenceMode
}

export interface McpToolDefinition<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string
  description: string
  input: S
  write: boolean
  /** Returns the text of the result. */
  run(args: z.infer<z.ZodObject<S>>, ctx: ToolContext): Promise<string>
}

function defineTool<S extends z.ZodRawShape>(tool: McpToolDefinition<S>): McpToolDefinition<S> {
  return tool
}

function requireWrite(access: McpAccess): void {
  if (access.level !== 'readwrite') throw new McpToolError(MCP_MESSAGES.readOnly)
}

/** Removes addresses and cluster internals from command output (explain, status, stats). */
export function scrubServerOutput(value: unknown, depth = 0): unknown {
  if (depth > 100 || typeof value !== 'object' || value === null) return value
  if ((value as { _bsontype?: unknown })._bsontype !== undefined) return value
  if (Array.isArray(value)) return value.map((item) => scrubServerOutput(item, depth + 1))
  if (Object.prototype.toString.call(value) === '[object Date]') return value
  const hidden = new Set([
    'host',
    'hostname',
    'hosts',
    'me',
    'primary',
    'passives',
    'arbiters',
    'serverInfo',
    'connectionString',
    'client',
    'clientMetadata',
    '$clusterTime',
    'operationTime',
    'signature',
    'syncSourceHost',
    'syncingTo'
  ])
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (hidden.has(key)) continue
    out[key] = scrubServerOutput(item, depth + 1)
  }
  return out
}

function limitArg(ctx: ToolContext, value: number | undefined): number {
  const { defaultLimit, maxDocuments } = ctx.runtime.limits
  return Math.min(value ?? defaultLimit, maxDocuments)
}

function maxTimeMS(ctx: ToolContext): number {
  return ctx.runtime.limits.maxTimeMS
}

function maxBytes(ctx: ToolContext): number {
  return ctx.runtime.limits.maxResponseBytes
}

/** The result text of find / aggregate. */
function documentsText(
  ctx: ToolContext,
  collected: Awaited<ReturnType<typeof collectDocuments>>
): string {
  const { serialized, hasMore, stoppedAtBytes } = collected
  return serializedDocumentsResult(
    serialized,
    { returned: serialized.length, hasMore },
    maxBytes(ctx),
    !stoppedAtBytes
  ).text
}

// ---------------------------------------------------------------------------------------
// Read tools

const listConnections = defineTool({
  name: 'list_connections',
  description:
    'Lists the MongoDB connections exposed to MCP clients: id, name, environment and access ' +
    'level (read or readwrite). Hosts, users and secrets are never shown.',
  input: {},
  write: false,
  run: (_args, ctx) => {
    const { principal } = ctx.runtime
    const connections = principal.connectionIds().flatMap((id) => {
      const access = principal.effectiveAccess(id)
      return access
        ? [{ id, name: access.name, environment: access.environment, access: access.level }]
        : []
    })
    return Promise.resolve(JSON.stringify({ connections }, null, 2))
  }
})

const listDatabases = defineTool({
  name: 'list_databases',
  description: 'Lists the exposed databases of a connection, with their size on disk in bytes.',
  input: { connection: connectionArg },
  write: false,
  run: async ({ connection }, ctx) => {
    const access = ctx.access(connection)
    const client = await ctx.client(access)
    const admin = client.db('admin').admin()
    let listed: { name: string; sizeOnDisk?: unknown; empty?: unknown }[]
    try {
      listed = (await admin.listDatabases()).databases
    } catch {
      listed = (await admin.listDatabases({ nameOnly: true, authorizedDatabases: true })).databases
    }
    const databases = listed
      .filter((db) => isDatabaseExposed(access.databases, db.name))
      .map((db) => {
        const size = bsonToNumber(db.sizeOnDisk)
        return size === undefined ? { name: db.name } : { name: db.name, sizeOnDisk: size }
      })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    return JSON.stringify({ databases }, null, 2)
  }
})

const listCollections = defineTool({
  name: 'list_collections',
  description:
    'Lists the collections and views of an exposed database, with an estimated document count.',
  input: { connection: connectionArg, database: databaseArg },
  write: false,
  run: async ({ connection, database }, ctx) => {
    const access = ctx.access(connection)
    const db = await ctx.database(access, database)
    const listed = await db
      .listCollections({}, { nameOnly: false, authorizedCollections: true })
      .toArray()
    const collections = await Promise.all(
      listed
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
        .slice(0, 500)
        .map(async (info) => {
          const type = (info as { type?: string }).type ?? 'collection'
          const entry: Record<string, unknown> = { name: info.name, type }
          if (type === 'collection' || type === 'timeseries') {
            try {
              entry['estimatedCount'] = await db
                .collection(info.name)
                .estimatedDocumentCount({ maxTimeMS: maxTimeMS(ctx) })
            } catch {
              // No privilege or not countable: listed without a count.
            }
          }
          const viewOn = (info as { options?: { viewOn?: unknown } }).options?.viewOn
          if (typeof viewOn === 'string') entry['viewOn'] = viewOn
          return entry
        })
    )
    return JSON.stringify({ collections }, null, 2)
  }
})

const collectionSchema = defineTool({
  name: 'collection_schema',
  description:
    'Field paths and BSON types found in a random sample ($sample) of documents, with how ' +
    'often each path appears. Array elements are listed under "path[]".',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    sampleSize: z.number().int().min(1).max(1000).optional().describe('Default 100, max 1000')
  },
  write: false,
  run: async ({ connection, database, collection, sampleSize }, ctx) => {
    const access = ctx.access(connection)
    const db = await ctx.database(access, database)
    const size = Math.min(sampleSize ?? 100, ctx.runtime.limits.maxSampleSize)
    const cursor = db.collection(collection).aggregate([{ $sample: { size } }], {
      maxTimeMS: maxTimeMS(ctx),
      ...PRESERVE_TYPES,
      batchSize: MAX_BATCH_SIZE,
      readPreference: ctx.readPreference(access)
    })
    // Analysed one document at a time; a sample of huge documents stops early.
    const schema = new SchemaAccumulator()
    let bytes = 0
    try {
      for await (const document of cursor) {
        schema.add(document)
        bytes += calculateObjectSize(document)
        if (bytes > MAX_SCHEMA_SAMPLE_BYTES) break
      }
    } finally {
      await cursor.close().catch(() => undefined)
    }
    return valueResult(
      { sampled: schema.size, fields: schema.result() },
      ctx.runtime.limits.maxResponseBytes
    ).text
  }
})

const find = defineTool({
  name: 'find',
  description:
    'Finds documents. filter, projection and sort are Extended JSON (or shell syntax). ' +
    'limit defaults to 20 and is capped at 500. Results are relaxed Extended JSON.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    filter: jsonObject.optional(),
    projection: jsonObject.optional(),
    sort: jsonObject.optional(),
    skip: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).optional().describe('Default 20, max 500')
  },
  write: false,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    const filter = parseDocument(args.filter, 'filter')
    const projection = parseDocument(args.projection, 'projection')
    const sort = parseDocument(args.sort, 'sort')
    assertNoServerJavaScript([filter, projection])
    const limit = limitArg(ctx, args.limit)
    const db = await ctx.database(access, args.database)
    const cursor = db.collection(args.collection).find(filter, {
      ...(Object.keys(projection).length > 0 ? { projection } : {}),
      ...(Object.keys(sort).length > 0 ? { sort } : {}),
      skip: args.skip ?? 0,
      limit: limit + 1,
      batchSize: Math.min(limit + 1, MAX_BATCH_SIZE),
      maxTimeMS: maxTimeMS(ctx),
      readPreference: ctx.readPreference(access)
    })
    return documentsText(ctx, await collectDocuments(cursor, limit, maxBytes(ctx)))
  }
})

const count = defineTool({
  name: 'count',
  description: 'Counts the documents matching a filter (countDocuments).',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    filter: jsonObject.optional()
  },
  write: false,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    const filter = parseDocument(args.filter, 'filter')
    assertNoServerJavaScript(filter)
    const db = await ctx.database(access, args.database)
    const total = await db.collection(args.collection).countDocuments(filter, {
      maxTimeMS: maxTimeMS(ctx),
      readPreference: ctx.readPreference(access)
    })
    return JSON.stringify({ count: total })
  }
})

const aggregate = defineTool({
  name: 'aggregate',
  description:
    'Runs an aggregation pipeline (Extended JSON array). $out, $merge, $function, $where and ' +
    '$accumulator are refused; $lookup, $graphLookup and $unionWith work within the same ' +
    'database. limit defaults to 20 and is capped at 500.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    pipeline: jsonArray,
    limit: z.number().int().min(1).optional().describe('Default 20, max 500')
  },
  write: false,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    const pipeline = parseArray(args.pipeline, 'pipeline') as Document[]
    checkPipeline(pipeline, args.database)
    const limit = limitArg(ctx, args.limit)
    const db = await ctx.database(access, args.database)
    const cursor = db.collection(args.collection).aggregate([...pipeline, { $limit: limit + 1 }], {
      maxTimeMS: maxTimeMS(ctx),
      batchSize: Math.min(limit + 1, MAX_BATCH_SIZE),
      readPreference: ctx.readPreference(access)
    })
    return documentsText(ctx, await collectDocuments(cursor, limit, maxBytes(ctx)))
  }
})

const explain = defineTool({
  name: 'explain',
  description:
    'explain("executionStats") of a find (filter, projection, sort, skip, limit) or of an ' +
    'aggregation pipeline: a summary (stages, index used, documents and keys examined, time) ' +
    'and the plan.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    filter: jsonObject.optional(),
    projection: jsonObject.optional(),
    sort: jsonObject.optional(),
    skip: z.number().int().min(0).optional(),
    limit: z.number().int().min(0).optional(),
    pipeline: jsonArray.optional().describe('Explain this pipeline instead of a find')
  },
  write: false,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    const options = {
      maxTimeMS: maxTimeMS(ctx),
      readPreference: ctx.readPreference(access)
    }
    let run: (db: Db) => Promise<Document>
    if (args.pipeline !== undefined) {
      const pipeline = parseArray(args.pipeline, 'pipeline') as Document[]
      checkPipeline(pipeline, args.database)
      run = (db) =>
        db.collection(args.collection).aggregate(pipeline, options).explain('executionStats')
    } else {
      const filter = parseDocument(args.filter, 'filter')
      const projection = parseDocument(args.projection, 'projection')
      const sort = parseDocument(args.sort, 'sort')
      assertNoServerJavaScript([filter, projection])
      run = (db) =>
        db
          .collection(args.collection)
          .find(filter, {
            ...options,
            ...(Object.keys(projection).length > 0 ? { projection } : {}),
            ...(Object.keys(sort).length > 0 ? { sort } : {}),
            ...(args.skip ? { skip: args.skip } : {}),
            ...(args.limit ? { limit: args.limit } : {})
          })
          .explain('executionStats')
    }
    const db = await ctx.database(access, args.database)
    const raw = await run(db)
    const summary = summarizeExplain(raw)
    return valueResult(
      { summary, explain: scrubServerOutput(raw) },
      ctx.runtime.limits.maxResponseBytes
    ).text
  }
})

const listIndexes = defineTool({
  name: 'list_indexes',
  description:
    'Lists the indexes of a collection with their options and usage ($indexStats: operations ' +
    'since the server started).',
  input: { connection: connectionArg, database: databaseArg, collection: collectionArg },
  write: false,
  run: async ({ connection, database, collection }, ctx) => {
    const access = ctx.access(connection)
    const db = await ctx.database(access, database)
    const coll = db.collection(collection)
    const indexes = (await coll.listIndexes().toArray()) as Document[]
    const usage = new Map<string, { ops: number | undefined; since: unknown }>()
    try {
      const stats = await coll
        .aggregate([{ $indexStats: {} }], { maxTimeMS: maxTimeMS(ctx) })
        .toArray()
      for (const stat of stats) {
        const accesses = stat['accesses'] as { ops?: unknown; since?: unknown } | undefined
        usage.set(String(stat['name']), {
          ops: bsonToNumber(accesses?.ops),
          since: accesses?.since
        })
      }
    } catch {
      // $indexStats needs a privilege the connection may not have: usage is omitted.
    }
    const result = indexes.map((index) => {
      const entry = scrubServerOutput(index) as Record<string, unknown>
      delete entry['v']
      const used = usage.get(String(index['name']))
      if (used) entry['usage'] = used
      return entry
    })
    return valueResult({ indexes: result }, ctx.runtime.limits.maxResponseBytes).text
  }
})

const serverStatus = defineTool({
  name: 'server_status',
  description:
    'Summary of serverStatus (version, uptime, connections, operation counters, memory), the ' +
    'replica set members (state and lag, without host names) and the operations running for ' +
    'more than a second on the exposed databases.',
  input: { connection: connectionArg },
  write: false,
  run: async ({ connection }, ctx) => {
    const access = ctx.access(connection)
    if (access.databases.mode === 'selected' && access.databases.names.length === 0) {
      throw new McpToolError(MCP_MESSAGES.noDatabaseExposed)
    }
    const client = await ctx.client(access)
    const admin = client.db('admin')
    const result: Record<string, unknown> = {}
    try {
      const status = await admin.command({ serverStatus: 1 })
      const connections = status['connections'] as Document | undefined
      const mem = status['mem'] as Document | undefined
      result['version'] = status['version']
      // The executable name only: the server's paths are none of the client's business.
      result['process'] = String(status['process'] ?? '')
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.exe$/i, '')
      result['uptimeSeconds'] = bsonToNumber(status['uptime'])
      result['connections'] = connections
        ? {
            current: bsonToNumber(connections['current']),
            available: bsonToNumber(connections['available'])
          }
        : undefined
      result['opcounters'] = status['opcounters']
      result['memoryMB'] = mem
        ? { resident: bsonToNumber(mem['resident']), virtual: bsonToNumber(mem['virtual']) }
        : undefined
    } catch (error) {
      // Driver messages may name hosts, users or file paths: hidden like any error.
      const config = ctx.runtime.clients.config(access.connectionId)
      result['serverStatus'] = `not available: ${sanitizeMessage((error as Error).message, config)}`
    }
    try {
      const rs = await admin.command({ replSetGetStatus: 1 })
      const members = (rs['members'] as Record<string, unknown>[] | undefined) ?? []
      const primary = members.find((m) => m['stateStr'] === 'PRIMARY')
      const primaryOptime = (primary?.['optimeDate'] as Date | undefined)?.getTime()
      result['replicaSet'] = {
        name: rs['set'] as unknown,
        members: members.map((member, index) => {
          const optime = (member['optimeDate'] as Date | undefined)?.getTime()
          return {
            member: index,
            state: member['stateStr'],
            health: bsonToNumber(member['health']),
            self: member['self'] === true,
            uptimeSeconds: bsonToNumber(member['uptime']),
            lagSeconds:
              primaryOptime !== undefined && optime !== undefined
                ? Math.max(0, Math.round((primaryOptime - optime) / 1000))
                : undefined
          }
        })
      }
    } catch {
      result['replicaSet'] = null
    }
    try {
      const ops = (await admin
        .aggregate([
          { $currentOp: { allUsers: true, idleConnections: false } },
          { $match: { active: true, secs_running: { $gte: 1 } } },
          { $project: { op: 1, ns: 1, secs_running: 1, planSummary: 1, desc: 1 } },
          { $limit: 200 }
        ])
        .toArray()) as Record<string, unknown>[]
      result['slowOperations'] = ops
        .filter((op) => {
          const ns = typeof op['ns'] === 'string' ? op['ns'] : ''
          const db = ns.split('.')[0] ?? ''
          return db !== '' && isDatabaseExposed(access.databases, db)
        })
        .map((op) => ({
          op: op['op'],
          ns: op['ns'],
          secondsRunning: bsonToNumber(op['secs_running']),
          planSummary: op['planSummary']
        }))
    } catch {
      result['slowOperations'] = 'not available: the connection may not list operations'
    }
    return valueResult(scrubServerOutput(result), ctx.runtime.limits.maxResponseBytes).text
  }
})

// ---------------------------------------------------------------------------------------
// Write tools

/** How a write is confirmed, besides its operation and preview. */
interface ConfirmOptions {
  /** "Trust for 10 minutes" may cover it (false for TTL indexes and `deleteMany`). */
  trustable: boolean
  warning?: McpConfirmQuestion['warning']
}

/** Asks, then writes. Shared by the four write tools. */
async function confirmed(
  ctx: ToolContext,
  tool: string,
  access: McpAccess,
  database: string,
  collection: string,
  operation: string | null,
  preview: WritePreview,
  reason: string | undefined,
  options: ConfirmOptions
): Promise<void> {
  await ctx.confirmWrite(tool, access, {
    database,
    collection,
    operation,
    affected: preview.affected,
    warning: options.warning ?? null,
    samples: preview.samples.slice(0, SAMPLE_COUNT).map((doc) => formatShellValue(doc, 2)),
    reason: reason?.trim() ? reason.trim() : null,
    trustable: options.trustable
  })
}

const insertDocumentsTool = defineTool({
  name: 'insert_documents',
  description:
    'Inserts up to 1,000 documents (Extended JSON array). The user confirms it in Mongrove first.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    documents: jsonArray.describe('Documents to insert (Extended JSON array, at most 1,000)'),
    reason: reasonArg
  },
  write: true,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    requireWrite(access)
    const documents = parseArray(args.documents, 'documents')
    if (documents.length === 0) throw new McpToolError('documents must not be empty')
    if (documents.length > ctx.runtime.limits.maxInsertDocuments) {
      throw new McpToolError(
        `at most ${ctx.runtime.limits.maxInsertDocuments} documents can be inserted at once`
      )
    }
    if (!documents.every((doc) => typeof doc === 'object' && doc !== null && !Array.isArray(doc))) {
      throw new McpToolError('every document must be an object')
    }
    assertNoServerJavaScript(documents)
    const db = await ctx.database(access, args.database)
    const docs = documents as Document[]
    await confirmed(
      ctx,
      'insert_documents',
      access,
      args.database,
      args.collection,
      insertShell(args.collection, docs),
      { affected: docs.length, samples: docs.slice(0, SAMPLE_COUNT) },
      args.reason,
      { trustable: true }
    )
    const result = await insertDocuments(db.collection(args.collection), docs)
    return toRelaxedJson(result)
  }
})

const updateDocumentsTool = defineTool({
  name: 'update_documents',
  description:
    'updateOne (default) or updateMany with a filter and an update document or pipeline. The ' +
    'user confirms it in Mongrove first, seeing how many documents it touches.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    filter: jsonObject,
    update: z
      .union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())])
      .describe('Update document ($set, $inc, …) or update pipeline, Extended JSON'),
    many: z.boolean().optional().describe('true = updateMany, false (default) = updateOne'),
    upsert: z.boolean().optional(),
    reason: reasonArg
  },
  write: true,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    requireWrite(access)
    const filter = parseDocument(args.filter, 'filter')
    const update = parseUpdate(args.update)
    assertNoServerJavaScript([filter, update])
    if (Array.isArray(update)) checkPipeline(update, args.database)
    const many = args.many === true
    const upsert = args.upsert === true
    const db = await ctx.database(access, args.database)
    const collection = db.collection(args.collection)
    const preview = await previewFilter(collection, filter, many, maxTimeMS(ctx))
    await confirmed(
      ctx,
      'update_documents',
      access,
      args.database,
      args.collection,
      updateShell(args.collection, filter, update, many, upsert),
      preview,
      args.reason,
      { trustable: true }
    )
    return toRelaxedJson(await updateDocuments(collection, filter, update, many, upsert))
  }
})

const deleteDocumentsTool = defineTool({
  name: 'delete_documents',
  description:
    'deleteOne (default) or deleteMany with a filter. An empty filter is always refused. The ' +
    'user confirms it in Mongrove first, seeing how many documents it deletes.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    filter: jsonObject,
    many: z.boolean().optional().describe('true = deleteMany, false (default) = deleteOne'),
    reason: reasonArg
  },
  write: true,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    requireWrite(access)
    const filter = parseDocument(args.filter, 'filter')
    if (isEmptyFilter(filter)) throw new McpToolError(MCP_MESSAGES.emptyDeleteFilter)
    assertNoServerJavaScript(filter)
    const many = args.many === true
    const db = await ctx.database(access, args.database)
    const collection = db.collection(args.collection)
    const preview = await previewFilter(collection, filter, many, maxTimeMS(ctx))
    await confirmed(
      ctx,
      'delete_documents',
      access,
      args.database,
      args.collection,
      deleteShell(args.collection, filter, many),
      preview,
      args.reason,
      // A deleteMany is asked every time, even with a trust.
      { trustable: !many }
    )
    return toRelaxedJson(await deleteDocuments(collection, filter, many))
  }
})

const createIndexTool = defineTool({
  name: 'create_index',
  description:
    'Creates an index. The user confirms the full command in Mongrove first. A TTL index ' +
    '(expireAfterSeconds) deletes documents automatically: it is always confirmed.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    keys: jsonObject.describe('Index keys, e.g. {"customerId": 1, "createdAt": -1}'),
    options: z
      .object({
        name: z.string().min(1).max(128).optional(),
        unique: z.boolean().optional(),
        sparse: z.boolean().optional(),
        hidden: z.boolean().optional(),
        expireAfterSeconds: z.number().int().min(0).optional(),
        partialFilterExpression: jsonObject.optional()
      })
      .optional(),
    reason: reasonArg
  },
  write: true,
  run: async (args, ctx) => {
    const access = ctx.access(args.connection)
    requireWrite(access)
    const keys = parseDocument(args.keys, 'keys')
    if (Object.keys(keys).length === 0) throw new McpToolError('keys must not be empty')
    const raw = args.options ?? {}
    const options: CreateIndexesOptions = {}
    if (raw.name !== undefined) options.name = raw.name
    if (raw.unique !== undefined) options.unique = raw.unique
    if (raw.sparse !== undefined) options.sparse = raw.sparse
    if (raw.hidden !== undefined) options.hidden = raw.hidden
    if (raw.expireAfterSeconds !== undefined) options.expireAfterSeconds = raw.expireAfterSeconds
    if (raw.partialFilterExpression !== undefined) {
      options.partialFilterExpression = parseDocument(
        raw.partialFilterExpression,
        'partialFilterExpression'
      )
    }
    assertNoServerJavaScript([keys, options])
    const db = await ctx.database(access, args.database)
    // A TTL index deletes documents by itself: destructive, never covered by a trust, and
    // the confirmation says how many documents would expire at once.
    const ttl = options.expireAfterSeconds
    const expiring =
      ttl === undefined
        ? null
        : await countExpiring(db.collection(args.collection), keys, options, maxTimeMS(ctx))
    await confirmed(
      ctx,
      'create_index',
      access,
      args.database,
      args.collection,
      createIndexShell(args.collection, keys, options),
      { affected: expiring, samples: [] },
      args.reason,
      ttl === undefined
        ? { trustable: true }
        : { trustable: false, warning: { kind: 'ttlIndex', expireAfterSeconds: ttl } }
    )
    return toRelaxedJson(await createIndex(db.collection(args.collection), keys, options))
  }
})

// ---------------------------------------------------------------------------------------
// Optional tools (only when the runtime provides what they need)

const queryHistory = defineTool({
  name: 'query_history',
  description:
    "The user's recent queries on a collection in Mongrove, newest first: find filters, " +
    'projections and sorts, and aggregation pipelines, as typed (shell syntax), so they can ' +
    'be reused. MCP calls are not included. Only on connections where the user turned it on.',
  input: {
    connection: connectionArg,
    database: databaseArg,
    collection: collectionArg,
    limit: z.number().int().min(1).max(100).optional().describe('Default 20, max 100')
  },
  write: false,
  run: (args, ctx) => {
    const access = ctx.access(args.connection)
    // Checked like any database argument, before anything is read.
    if (!isDatabaseExposed(access.databases, args.database)) {
      throw new McpToolError(MCP_MESSAGES.databaseNotFound)
    }
    const history = ctx.runtime.history
    if (!history) throw new McpToolError('query_history is not available')
    if (!access.queryHistory) {
      throw new McpToolError(
        'query_history is not enabled for this connection: the user can turn it on in ' +
          "Mongrove's MCP settings"
      )
    }
    const entries = history.recent(
      access.connectionId,
      args.database,
      args.collection,
      args.limit ?? 20
    )
    return Promise.resolve(valueResult({ entries }, ctx.runtime.limits.maxResponseBytes).text)
  }
})

/** Tools registered only when the runtime has a query history (desktop app). */
export const MCP_HISTORY_TOOLS = [queryHistory] as const

/** Every tool, in the order clients list them. */
export const MCP_TOOLS = [
  listConnections,
  listDatabases,
  listCollections,
  collectionSchema,
  find,
  count,
  aggregate,
  explain,
  listIndexes,
  serverStatus,
  insertDocumentsTool,
  updateDocumentsTool,
  deleteDocumentsTool,
  createIndexTool
] as const

export const MCP_TOOL_NAMES: readonly string[] = [...MCP_TOOLS, ...MCP_HISTORY_TOOLS].map(
  (tool) => tool.name
)

/** `collection_schema`, also served as the schema resource. */
export const COLLECTION_SCHEMA_TOOL = collectionSchema
