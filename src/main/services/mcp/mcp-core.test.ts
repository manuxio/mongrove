import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { Binary, MongoClient, MongoNetworkError } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { AccessLevel } from '@shared/types/auth'
import type { ConnectionConfig, Environment } from '@shared/types/connection'
import {
  isDatabaseExposed,
  type McpActivityEntry,
  type McpConnectionSettings,
  type McpLevel
} from '@shared/types/mcp'
import { testConnectionConfig } from '../query/test-support'
import { combineAccess, createDesktopPrincipal, createPrincipal } from './access'
import { MCP_MESSAGES } from './errors'
import { createMcpServer } from './mcp-server'
import { MCP_TOOL_NAMES } from './tools'
import {
  DEFAULT_MCP_LIMITS,
  McpTrustStore,
  type McpCaller,
  type McpConfirmQuestion,
  type McpConfirmResult,
  type McpLimits,
  type McpRuntime
} from './types'

const PASSWORD = 'Sup3r-Secret-P4ssw0rd'
const USERNAME = 'reporting_reader'
const HIDDEN_DB = 'secret_hr'

let mongo: MongoMemoryServer
let mongoClient: MongoClient
let port: number

function settings(
  level: McpLevel,
  mode: 'all' | 'selected' = 'selected',
  names: string[] = ['shop'],
  confirmWrites = true
): McpConnectionSettings {
  return { level, databases: { mode, names }, confirmWrites, queryHistory: false }
}

function config(
  id: string,
  environment: Environment,
  mcp: McpConnectionSettings | undefined
): ConnectionConfig {
  const base = testConnectionConfig({
    id,
    name: `Conn ${id}`,
    hosts: [{ host: '127.0.0.1', port }],
    auth: { mechanism: 'DEFAULT', username: USERNAME }
  })
  base.appearance.environment = environment
  if (mcp) base.mcp = mcp
  return base
}

let configs: ConnectionConfig[]

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  port = Number(new URL(mongo.getUri()).port)
  mongoClient = await MongoClient.connect(mongo.getUri())
})

afterAll(async () => {
  await mongoClient.close()
  await mongo.stop()
})

beforeEach(async () => {
  await mongoClient.db('shop').dropDatabase()
  await mongoClient.db(HIDDEN_DB).dropDatabase()
  await mongoClient.db('logs').dropDatabase()
  await mongoClient
    .db('shop')
    .collection('orders')
    .insertMany([
      { n: 1, item: 'apple', customer: 'c1', blob: new Binary(Buffer.alloc(2048, 1)) },
      { n: 2, item: 'pear', customer: 'c1' },
      { n: 3, item: 'plum', customer: 'c2', nested: { a: [1, 'x'] } }
    ])
  await mongoClient.db(HIDDEN_DB).collection('salaries').insertOne({ who: 'x', amount: 1 })
  await mongoClient.db('logs').collection('events').insertOne({ at: new Date() })
  configs = [
    config('c-read', 'test', settings('read')),
    config('c-rw', 'development', settings('readwrite', 'all', [])),
    config('c-prod', 'production', settings('readwrite', 'selected', ['shop'], false)),
    config('c-hidden', 'test', settings('hidden', 'all', [])),
    config('c-unset', 'test', undefined),
    config('c-nodb', 'test', settings('read', 'selected', [])),
    config('c-down', 'test', settings('read', 'all', []))
  ]
})

interface Harness {
  client: Client
  audit: McpActivityEntry[]
  questions: McpConfirmQuestion[]
  answer: { result: McpConfirmResult }
  call(name: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean }>
  outputs: string[]
  close(): Promise<void>
}

const harnesses: Harness[] = []

afterEach(async () => {
  for (const harness of harnesses.splice(0)) await harness.close()
})

async function harness(
  options: {
    userAccess?: (id: string) => AccessLevel | null
    readOnlyToken?: boolean
    limits?: Partial<McpLimits>
    trust?: McpTrustStore
  } = {}
): Promise<Harness> {
  const audit: McpActivityEntry[] = []
  const questions: McpConfirmQuestion[] = []
  const answer: { result: McpConfirmResult } = { result: { outcome: 'allowed', trust: false } }
  const caller: McpCaller = {
    sub: 'bob',
    client: 'Test client 1.0',
    tokenKind: 'pat',
    trustKey: 'bob:test'
  }
  const runtime: McpRuntime = {
    principal: createPrincipal(
      caller,
      () => configs,
      options.userAccess ?? (() => 'readwrite'),
      () => ({ connectionIds: null, readOnly: options.readOnlyToken === true })
    ),
    clients: {
      client: (id) => {
        if (id === 'c-down') {
          return Promise.reject(
            new MongoNetworkError(
              `connect ECONNREFUSED 127.0.0.1:${port} for mongodb://${USERNAME}:${PASSWORD}@127.0.0.1:${port}/`
            )
          )
        }
        return Promise.resolve(mongoClient)
      },
      config: (id) => {
        const found = configs.find((c) => c.id === id)
        if (!found) throw new Error('unknown')
        return found
      }
    },
    confirm: {
      confirm: (question) => {
        questions.push(question)
        return Promise.resolve(answer.result)
      }
    },
    audit: { record: (entry) => audit.push(entry) },
    trust: options.trust ?? new McpTrustStore(),
    limits: { ...DEFAULT_MCP_LIMITS, ...options.limits }
  }
  const server = createMcpServer(runtime, '0.0.0-test')
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'test', version: '1.0.0' })
  await client.connect(clientTransport)
  const outputs: string[] = []
  const h: Harness = {
    client,
    audit,
    questions,
    answer,
    outputs,
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args })
      const content = result.content as { type: string; text: string }[]
      const text = content.map((c) => c.text).join('\n')
      outputs.push(text)
      return { text, isError: result.isError === true }
    },
    async close() {
      await client.close()
      await server.close()
    }
  }
  harnesses.push(h)
  return h
}

function json<T = Record<string, unknown>>(text: string): T {
  return JSON.parse(text) as T
}

describe('permission matrix', () => {
  const levels: McpLevel[] = ['hidden', 'read', 'readwrite']
  const environments: Environment[] = ['production', 'test']
  const users: (AccessLevel | null)[] = [null, 'read', 'readwrite']
  const rank = { hidden: 0, read: 1, readwrite: 2 }

  for (const level of levels) {
    for (const environment of environments) {
      for (const user of users) {
        for (const readOnly of [false, true]) {
          it(`${level} × ${environment} × user ${user ?? 'none'} × token ${readOnly ? 'read-only' : 'full'}`, () => {
            const c = config('x', environment, settings(level, 'selected', ['shop'], false))
            const access = combineAccess(c, user, { connectionIds: null, readOnly })
            const expected =
              user === null || level === 'hidden'
                ? 'hidden'
                : (['read', 'readwrite'] as const)[
                    Math.min(rank[level], rank[user], readOnly ? 1 : 2) - 1
                  ]
            expect(access?.level ?? 'hidden').toBe(expected)
            if (access) expect(access.confirmWrites).toBe(environment === 'production')
          })
        }
      }
    }
  }

  it('database scope: all excludes admin/local/config unless ticked; selected only ticked', () => {
    const all = { mode: 'all' as const, names: [] }
    expect(
      ['shop', 'logs', 'admin', 'local', 'config'].map((d) => isDatabaseExposed(all, d))
    ).toEqual([true, true, false, false, false])
    const allPlusAdmin = { mode: 'all' as const, names: ['admin'] }
    expect(isDatabaseExposed(allPlusAdmin, 'admin')).toBe(true)
    const selected = { mode: 'selected' as const, names: ['shop'] }
    expect(['shop', 'logs', 'admin'].map((d) => isDatabaseExposed(selected, d))).toEqual([
      true,
      false,
      false
    ])
  })

  it('token restriction to some connections hides the others', () => {
    const c = config('x', 'test', settings('readwrite'))
    expect(combineAccess(c, 'readwrite', { connectionIds: ['y'], readOnly: false })).toBeNull()
    expect(combineAccess(c, 'readwrite', { connectionIds: ['x'], readOnly: false })?.level).toBe(
      'readwrite'
    )
  })

  it('a connection without MCP settings is hidden', () => {
    expect(combineAccess(config('x', 'test', undefined), 'readwrite')).toBeNull()
  })

  it('the desktop principal sees what the connection settings expose', () => {
    const principal = createDesktopPrincipal(() => configs, 'Claude Desktop')
    expect(principal.connectionIds()).toEqual(['c-read', 'c-rw', 'c-prod', 'c-nodb', 'c-down'])
    expect(principal.effectiveAccess('c-rw')?.level).toBe('readwrite')
    expect(principal.caller.tokenKind).toBe('desktop')
  })
})

describe('read tools through an MCP client', () => {
  it('lists every tool', async () => {
    const h = await harness()
    const { tools } = await h.client.listTools()
    // query_history needs a query history (desktop runtime only).
    expect(tools.map((t) => t.name)).toEqual(MCP_TOOL_NAMES.filter((n) => n !== 'query_history'))
    expect(tools.find((t) => t.name === 'find')?.annotations?.readOnlyHint).toBe(true)
  })

  it('list_connections shows exposed connections without hosts or users', async () => {
    const h = await harness()
    const { text } = await h.call('list_connections')
    expect(json(text)).toEqual({
      connections: [
        { id: 'c-read', name: 'Conn c-read', environment: 'test', access: 'read' },
        { id: 'c-rw', name: 'Conn c-rw', environment: 'development', access: 'readwrite' },
        { id: 'c-prod', name: 'Conn c-prod', environment: 'production', access: 'readwrite' },
        { id: 'c-nodb', name: 'Conn c-nodb', environment: 'test', access: 'read' },
        { id: 'c-down', name: 'Conn c-down', environment: 'test', access: 'read' }
      ]
    })
  })

  it('applies the user access and a read-only token', async () => {
    const h = await harness({
      userAccess: (id) => (id === 'c-rw' ? 'read' : id === 'c-read' ? null : 'readwrite'),
      readOnlyToken: false
    })
    const list = json<{ connections: { id: string; access: string }[] }>(
      (await h.call('list_connections')).text
    ).connections
    expect(list.find((c) => c.id === 'c-read')).toBeUndefined()
    expect(list.find((c) => c.id === 'c-rw')?.access).toBe('read')

    const ro = await harness({ readOnlyToken: true })
    const roList = json<{ connections: { access: string }[] }>(
      (await ro.call('list_connections')).text
    ).connections
    expect(roList.every((c) => c.access === 'read')).toBe(true)
    const insert = await ro.call('insert_documents', {
      connection: 'c-rw',
      database: 'shop',
      collection: 'orders',
      documents: [{ n: 9 }]
    })
    expect(insert).toEqual({ isError: true, text: MCP_MESSAGES.readOnly })
  })

  it('hidden and unknown connections get the same error', async () => {
    const h = await harness()
    for (const connection of ['c-hidden', 'c-unset', 'nope']) {
      expect(await h.call('list_databases', { connection })).toEqual({
        isError: true,
        text: MCP_MESSAGES.connectionNotFound
      })
    }
  })

  it('accepts a connection name instead of the id', async () => {
    const h = await harness()
    const { text, isError } = await h.call('count', {
      connection: 'Conn c-read',
      database: 'shop',
      collection: 'orders'
    })
    expect(isError).toBe(false)
    expect(json(text)).toEqual({ count: 3 })
  })

  it('list_databases shows only exposed databases', async () => {
    const h = await harness()
    const selected = json<{ databases: { name: string }[] }>(
      (await h.call('list_databases', { connection: 'c-read' })).text
    )
    expect(selected.databases.map((d) => d.name)).toEqual(['shop'])
    const all = json<{ databases: { name: string }[] }>(
      (await h.call('list_databases', { connection: 'c-rw' })).text
    )
    const names = all.databases.map((d) => d.name)
    expect(names).toContain('shop')
    expect(names).toContain(HIDDEN_DB)
    expect(names).not.toContain('admin')
    expect(names).not.toContain('local')
    expect(names).not.toContain('config')
  })

  it('hidden databases and missing ones get the same error, and their names never leak', async () => {
    const h = await harness()
    const missing = await h.call('find', {
      connection: 'c-read',
      database: 'does_not_exist',
      collection: 'x'
    })
    const hidden = await h.call('find', {
      connection: 'c-read',
      database: HIDDEN_DB,
      collection: 'salaries'
    })
    expect(missing).toEqual({ isError: true, text: MCP_MESSAGES.databaseNotFound })
    expect(hidden).toEqual(missing)
    for (const tool of ['list_collections', 'count', 'collection_schema', 'list_indexes']) {
      const result = await h.call(tool, {
        connection: 'c-read',
        database: 'admin',
        collection: 'system.users'
      })
      expect(result).toEqual({ isError: true, text: MCP_MESSAGES.databaseNotFound })
    }
    await h.call('list_databases', { connection: 'c-read' })
    await h.call('list_collections', { connection: 'c-read', database: 'shop' })
    await h.call('server_status', { connection: 'c-read' })
    // $lookup into another database is refused without naming it.
    const lookup = await h.call('aggregate', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      pipeline: [{ $lookup: { from: { db: HIDDEN_DB, coll: 'salaries' }, as: 'x', pipeline: [] } }]
    })
    expect(lookup.isError).toBe(true)
    const everything = h.outputs.join('\n')
    expect(everything).not.toContain(HIDDEN_DB)
    expect(everything).not.toContain('logs')
  })

  it('find returns relaxed EJSON with binary placeholders, sort and projection', async () => {
    const h = await harness()
    const { text } = await h.call('find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      filter: '{ customer: "c1" }',
      sort: { n: -1 },
      projection: { _id: 0 }
    })
    const result = json<{ returned: number; hasMore: boolean; documents: unknown[] }>(text)
    expect(result.returned).toBe(2)
    expect(result.hasMore).toBe(false)
    expect(result.documents).toEqual([
      { n: 2, item: 'pear', customer: 'c1' },
      { n: 1, item: 'apple', customer: 'c1', blob: '<binary data: 2048 bytes, subtype 0>' }
    ])
  })

  it('accepts canonical EJSON and shell syntax in filters', async () => {
    const h = await harness()
    const doc = await mongoClient.db('shop').collection('orders').findOne({ n: 3 })
    const id = doc?._id.toHexString() ?? ''
    for (const filter of [{ _id: { $oid: id } }, `{ _id: ObjectId("${id}") }`]) {
      const { text } = await h.call('find', {
        connection: 'c-read',
        database: 'shop',
        collection: 'orders',
        filter
      })
      const result = json<{ documents: { _id: { $oid: string } }[] }>(text)
      expect(result.documents.map((d) => d._id.$oid)).toEqual([id])
    }
    const bad = await h.call('find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      filter: '{ a: alert(1) }'
    })
    expect(bad.isError).toBe(true)
  })

  it('collection_schema reports paths, types and frequency', async () => {
    const h = await harness()
    const { text } = await h.call('collection_schema', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      sampleSize: 10
    })
    const schema = json<{
      sampled: number
      fields: { path: string; types: object; frequency: number }[]
    }>(text)
    expect(schema.sampled).toBe(3)
    const byPath = Object.fromEntries(schema.fields.map((f) => [f.path, f]))
    expect(byPath['n']?.types).toEqual({ int: 3 })
    expect(byPath['blob']?.frequency).toBe(0.33)
    expect(byPath['nested.a[]']?.types).toEqual({ int: 1, string: 1 })
  })

  it('aggregate, count, explain and list_indexes', async () => {
    const h = await harness()
    const agg = json<{ documents: unknown[] }>(
      (
        await h.call('aggregate', {
          connection: 'c-read',
          database: 'shop',
          collection: 'orders',
          pipeline: '[{ $group: { _id: "$customer", total: { $sum: 1 } } }, { $sort: { _id: 1 } }]'
        })
      ).text
    )
    expect(agg.documents).toEqual([
      { _id: 'c1', total: 2 },
      { _id: 'c2', total: 1 }
    ])
    const explain = json<{ summary: { isCollectionScan: boolean }; explain: object }>(
      (
        await h.call('explain', {
          connection: 'c-read',
          database: 'shop',
          collection: 'orders',
          filter: { n: 1 }
        })
      ).text
    )
    expect(explain.summary.isCollectionScan).toBe(true)
    expect(JSON.stringify(explain.explain)).not.toContain('serverInfo')
    const indexes = json<{ indexes: { name: string }[] }>(
      (
        await h.call('list_indexes', {
          connection: 'c-read',
          database: 'shop',
          collection: 'orders'
        })
      ).text
    )
    expect(indexes.indexes.map((i) => i.name)).toEqual(['_id_'])
  })

  it('server_status needs an exposed database and hides member hosts', async () => {
    const h = await harness()
    expect(await h.call('server_status', { connection: 'c-nodb' })).toEqual({
      isError: true,
      text: MCP_MESSAGES.noDatabaseExposed
    })
    const status = await h.call('server_status', { connection: 'c-read' })
    expect(status.isError).toBe(false)
    expect(json<{ version: string }>(status.text).version).toMatch(/^\d+\./)
  })
})

describe('guards', () => {
  const rejected: [string, unknown][] = [
    ['$out', [{ $out: 'copy' }]],
    ['$merge', [{ $merge: { into: 'copy' } }]],
    [
      '$function',
      [{ $addFields: { x: { $function: { body: 'return 1', args: [], lang: 'js' } } } }]
    ],
    ['$accumulator', [{ $group: { _id: null, x: { $accumulator: {} } } }]],
    ['$where in $match', [{ $match: { $where: 'true' } }]],
    ['$out in $facet', [{ $facet: { a: [{ $out: 'copy' }] } }]],
    ['$currentOp', [{ $currentOp: {} }]],
    ['$merge in $lookup', [{ $lookup: { from: 'x', as: 'y', pipeline: [{ $merge: 'z' }] } }]]
  ]
  for (const [label, pipeline] of rejected) {
    it(`aggregate refuses ${label}`, async () => {
      const h = await harness()
      const result = await h.call('aggregate', {
        connection: 'c-read',
        database: 'shop',
        collection: 'orders',
        pipeline
      })
      expect(result.isError).toBe(true)
      expect(await mongoClient.db('shop').listCollections({ name: 'copy' }).toArray()).toEqual([])
    })
  }

  it('find refuses $where', async () => {
    const h = await harness()
    const result = await h.call('find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      filter: { $where: 'sleep(1000) || true' }
    })
    expect(result).toEqual({ isError: true, text: MCP_MESSAGES.serverJavaScript })
  })

  it('delete_documents always refuses an empty filter', async () => {
    const h = await harness()
    for (const many of [true, false]) {
      for (const filter of [{}, '', '{}']) {
        const result = await h.call('delete_documents', {
          connection: 'c-rw',
          database: 'shop',
          collection: 'orders',
          filter,
          many
        })
        expect(result).toEqual({ isError: true, text: MCP_MESSAGES.emptyDeleteFilter })
      }
    }
    expect(h.questions).toEqual([])
    expect(await mongoClient.db('shop').collection('orders').countDocuments()).toBe(3)
  })
})

describe('limits', () => {
  it('caps find and aggregate at maxDocuments', async () => {
    await mongoClient
      .db('shop')
      .collection('many')
      .insertMany(Array.from({ length: 600 }, (_, n) => ({ n })))
    const h = await harness()
    const found = json<{ returned: number; hasMore: boolean }>(
      (
        await h.call('find', {
          connection: 'c-read',
          database: 'shop',
          collection: 'many',
          limit: 10_000
        })
      ).text
    )
    expect(found).toMatchObject({ returned: 500, hasMore: true })
    const byDefault = json<{ returned: number }>(
      (await h.call('find', { connection: 'c-read', database: 'shop', collection: 'many' })).text
    )
    expect(byDefault.returned).toBe(20)
  })

  it('cuts a large result at the response limit and says so', async () => {
    await mongoClient
      .db('shop')
      .collection('big')
      .insertMany(Array.from({ length: 50 }, (_, n) => ({ n, text: 'x'.repeat(200) })))
    const h = await harness({ limits: { maxResponseBytes: 4096 } })
    const { text } = await h.call('find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'big',
      limit: 50
    })
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(4096)
    const result = json<{ returned: number; truncated: string; documents: unknown[] }>(text)
    expect(result.returned).toBe(50)
    expect(result.documents.length).toBeGreaterThan(0)
    expect(result.documents.length).toBeLessThan(50)
    expect(result.truncated).toContain(`${result.documents.length} of 50 documents`)
  })
})

describe('write tools', () => {
  it('asks before inserting, with the operation and the count', async () => {
    const h = await harness()
    const result = await h.call('insert_documents', {
      connection: 'c-rw',
      database: 'shop',
      collection: 'orders',
      documents: [{ n: 10, at: { $date: '2026-01-01T00:00:00Z' } }, { n: 11 }],
      reason: 'Add two orders'
    })
    expect(result.isError).toBe(false)
    expect(json<{ insertedCount: number }>(result.text).insertedCount).toBe(2)
    expect(h.questions).toHaveLength(1)
    expect(h.questions[0]).toMatchObject({
      client: 'Test client 1.0',
      tool: 'insert_documents',
      connectionId: 'c-rw',
      connectionName: 'Conn c-rw',
      environment: 'development',
      database: 'shop',
      collection: 'orders',
      affected: 2,
      reason: 'Add two orders',
      canTrust: true
    })
    expect(h.questions[0]?.operation).toContain('db.orders.insertMany([')
    expect(h.questions[0]?.operation).toContain('ISODate("2026-01-01T00:00:00.000Z")')
    const stored = await mongoClient.db('shop').collection('orders').findOne({ n: 10 })
    expect(stored?.['at']).toBeInstanceOf(Date)
  })

  it('a denial, a timeout or no session changes nothing', async () => {
    const h = await harness()
    const cases: [McpConfirmResult, string, string][] = [
      [{ outcome: 'denied' }, MCP_MESSAGES.deniedByUser, 'denied'],
      [{ outcome: 'timeout' }, MCP_MESSAGES.deniedTimeout, 'timeout'],
      [{ outcome: 'noSession' }, MCP_MESSAGES.deniedNoSession, 'denied']
    ]
    for (const [answer, message, outcome] of cases) {
      h.answer.result = answer
      const result = await h.call('update_documents', {
        connection: 'c-rw',
        database: 'shop',
        collection: 'orders',
        filter: { customer: 'c1' },
        update: { $set: { flagged: true } },
        many: true
      })
      expect(result).toEqual({ isError: true, text: message })
      expect(h.audit.at(-1)?.outcome).toBe(outcome)
    }
    expect(h.questions[0]).toMatchObject({ affected: 2 })
    expect(h.questions[0]?.samples).toHaveLength(2)
    expect(h.questions[0]?.operation).toContain('db.orders.updateMany(')
    expect(
      await mongoClient.db('shop').collection('orders').countDocuments({ flagged: true })
    ).toBe(0)
  })

  it('update and delete after the user allows them', async () => {
    const h = await harness()
    const update = await h.call('update_documents', {
      connection: 'c-rw',
      database: 'shop',
      collection: 'orders',
      filter: { n: 1 },
      update: { $set: { flagged: true } }
    })
    expect(json(update.text)).toMatchObject({ matchedCount: 1, modifiedCount: 1 })
    const removed = await h.call('delete_documents', {
      connection: 'c-rw',
      database: 'shop',
      collection: 'orders',
      filter: { customer: 'c1' },
      many: true
    })
    expect(json(removed.text)).toEqual({ deletedCount: 2 })
    const index = await h.call('create_index', {
      connection: 'c-rw',
      database: 'shop',
      collection: 'orders',
      keys: { customer: 1 },
      options: { name: 'by_customer' }
    })
    expect(json(index.text)).toEqual({ name: 'by_customer' })
    expect(h.questions.map((q) => q.tool)).toEqual([
      'update_documents',
      'delete_documents',
      'create_index'
    ])
    expect(h.questions[2]?.operation).toContain('createIndex(')
  })

  it('"Trust for 10 minutes" skips the next confirmation of the same tool and connection', async () => {
    let now = 1_000_000
    const trust = new McpTrustStore(() => now)
    const h = await harness({ trust })
    h.answer.result = { outcome: 'allowed', trust: true }
    const insert = (): Promise<unknown> =>
      h.call('insert_documents', {
        connection: 'c-rw',
        database: 'shop',
        collection: 'orders',
        documents: [{ n: 99 }]
      })
    await insert()
    await insert()
    expect(h.questions).toHaveLength(1)
    now += 11 * 60_000
    await insert()
    expect(h.questions).toHaveLength(2)
  })

  it('production: never trusted, always confirmed', async () => {
    const h = await harness()
    h.answer.result = { outcome: 'allowed', trust: true }
    for (let i = 0; i < 2; i++) {
      await h.call('insert_documents', {
        connection: 'c-prod',
        database: 'shop',
        collection: 'orders',
        documents: [{ n: 100 + i }]
      })
    }
    expect(h.questions.map((q) => q.canTrust)).toEqual([false, false])
  })

  it('without confirmation (non-production setting) the write runs directly', async () => {
    configs.push(config('c-noconfirm', 'test', settings('readwrite', 'all', [], false)))
    const h = await harness()
    const result = await h.call('insert_documents', {
      connection: 'c-noconfirm',
      database: 'shop',
      collection: 'orders',
      documents: [{ n: 7 }]
    })
    expect(result.isError).toBe(false)
    expect(h.questions).toEqual([])
  })

  it('read level refuses writes before asking', async () => {
    const h = await harness()
    const result = await h.call('delete_documents', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      filter: { n: 1 }
    })
    expect(result).toEqual({ isError: true, text: MCP_MESSAGES.readOnly })
    expect(h.questions).toEqual([])
  })
})

describe('audit and secrets', () => {
  it('records every call and never shows hosts, users or passwords', async () => {
    const h = await harness()
    const calls: [string, Record<string, unknown>][] = [
      ['list_connections', {}],
      ['list_databases', { connection: 'c-read' }],
      ['list_collections', { connection: 'c-read', database: 'shop' }],
      ['collection_schema', { connection: 'c-read', database: 'shop', collection: 'orders' }],
      ['find', { connection: 'c-read', database: 'shop', collection: 'orders' }],
      ['count', { connection: 'c-read', database: 'shop', collection: 'orders' }],
      ['aggregate', { connection: 'c-read', database: 'shop', collection: 'orders', pipeline: [] }],
      ['explain', { connection: 'c-read', database: 'shop', collection: 'orders' }],
      ['explain', { connection: 'c-read', database: 'shop', collection: 'orders', pipeline: [] }],
      ['list_indexes', { connection: 'c-read', database: 'shop', collection: 'orders' }],
      ['server_status', { connection: 'c-read' }],
      ['list_databases', { connection: 'c-down' }],
      ['find', { connection: 'c-down', database: 'shop', collection: 'orders' }],
      [
        'find',
        { connection: 'c-read', database: 'shop', collection: 'orders', filter: '{ $bad: 1 }' }
      ],
      [
        'insert_documents',
        { connection: 'c-rw', database: 'shop', collection: 'orders', documents: [{ n: 5 }] }
      ],
      [
        'update_documents',
        {
          connection: 'c-rw',
          database: 'shop',
          collection: 'orders',
          filter: { n: 5 },
          update: { $inc: { n: 1 } }
        }
      ],
      [
        'delete_documents',
        { connection: 'c-rw', database: 'shop', collection: 'orders', filter: { n: 6 } }
      ],
      [
        'create_index',
        { connection: 'c-rw', database: 'shop', collection: 'orders', keys: { n: 1 } }
      ]
    ]
    for (const [name, args] of calls) await h.call(name, args)
    const down = h.outputs[11] ?? ''
    expect(down).toContain('<hidden>')
    const everything = JSON.stringify([h.outputs, h.audit, h.questions])
    for (const secret of [PASSWORD, USERNAME, '127.0.0.1', `:${port}`, 'mongodb://', 'Users']) {
      expect(everything).not.toContain(secret)
    }
    expect(h.audit).toHaveLength(calls.length)
    expect(h.audit[0]).toMatchObject({
      sub: 'bob',
      client: 'Test client 1.0',
      tokenKind: 'pat',
      tool: 'list_connections',
      outcome: 'ok'
    })
    expect(h.audit[4]).toMatchObject({
      tool: 'find',
      connectionId: 'c-read',
      database: 'shop',
      collection: 'orders'
    })
    expect(h.audit[4]?.resultBytes).toBeGreaterThan(0)
    expect(h.audit[11]?.outcome).toBe('error')
  })
})
