import {
  Binary,
  Decimal128,
  Double,
  Int32,
  Long,
  MongoClient,
  ObjectId,
  UUID,
  type Document
} from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { EJSON } from 'bson'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { parseUnauthorizedMessage } from '@shared/query/unauthorized'
import type { FindRequest, QueryText } from '@shared/types/query'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { summarizeExplain } from './explain-summary'
import { QueryService } from './query-service'
import {
  FakeClientProvider,
  startTestServer,
  TEST_CONNECTION_ID,
  testConnectionConfig,
  type TestServer
} from './test-support'

let env: TestServer
let service: QueryService
let nextId = 0

const DB = 'qdb'
const emptyQuery: QueryText = { filter: '', projection: '', sort: '', skip: 0, limit: 0 }

function request(
  overrides: Omit<Partial<FindRequest>, 'query'> & { query?: Partial<QueryText> } = {}
): FindRequest {
  const { query, ...rest } = overrides
  return {
    connectionId: TEST_CONNECTION_ID,
    database: DB,
    collection: 'items',
    operationId: `op-${++nextId}`,
    page: 0,
    pageSize: 10,
    ...rest,
    query: { ...emptyQuery, sort: '{ i: 1 }', ...query }
  }
}

function values(documents: ReturnType<typeof toIpc>): number[] {
  return fromIpc<Array<{ i: Int32 }>>(documents).map((doc) => doc.i.value)
}

async function waitFor(condition: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await condition()) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('condition not met in time')
}

async function serverOpsWithComment(comment: string): Promise<Document[]> {
  return env.client
    .db('admin')
    .aggregate([{ $currentOp: { localOps: true } }, { $match: { 'command.comment': comment } }])
    .toArray()
}

/** Server find operations on a collection of the test database. */
async function serverFindsOn(collection: string): Promise<Document[]> {
  return env.client
    .db('admin')
    .aggregate([
      { $currentOp: { localOps: true } },
      { $match: { 'command.find': collection, 'command.$db': DB } }
    ])
    .toArray()
}

beforeAll(async () => {
  env = await startTestServer()
  service = new QueryService(env.provider)
  const items = Array.from({ length: 25 }, (_, i) => ({ i: new Int32(i), even: i % 2 === 0 }))
  await env.client.db(DB).collection('items').insertMany(items)
  await env.client.db(DB).collection('indexed').insertMany(items)
  await env.client.db(DB).collection('indexed').createIndex({ i: 1 })
})

afterAll(async () => {
  await env?.stop()
})

describe('pages read in groups', () => {
  const MB = 1024 * 1024
  beforeAll(async () => {
    await env.client
      .db(DB)
      .collection('big')
      .insertMany(Array.from({ length: 12 }, (_, i) => ({ i, text: 'x'.repeat(MB) })))
  })

  it('stops at maxBytes and goes on from the offset, without gaps or repeats', async () => {
    const base = { collection: 'big', pageSize: 11 }
    const first = request({ ...base, maxBytes: 6 * MB })
    let group = await service.find(first)
    const seen = values(group.documents)
    expect(group.more).toBe('next')
    expect(service.runningOperations()).toContain(first.operationId)
    while (group.more === 'next') {
      group = await service.findNext(first)
      seen.push(...values(group.documents))
    }
    expect(group).toMatchObject({ more: 'limit', hasMore: true })
    expect(group.bytes).toBeLessThanOrEqual(6 * MB)
    expect(service.runningOperations()).not.toContain(first.operationId)

    const second = request({ ...base, maxBytes: 100 * MB, offset: seen.length })
    group = await service.find(second)
    expect(group.firstIndex).toBe(seen.length)
    seen.push(...values(group.documents))
    while (group.more === 'next') {
      group = await service.findNext(second)
      seen.push(...values(group.documents))
    }
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(group.hasMore).toBe(true)
  })

  it('cancel closes a read waiting for its next group', async () => {
    const find = request({ collection: 'big', pageSize: 12, maxBytes: 100 * MB })
    expect((await service.find(find)).more).toBe('next')
    await service.cancel(find.operationId)
    expect(service.runningOperations()).not.toContain(find.operationId)
    await expect(service.findNext(find)).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.cancelled
    })
  })
})

describe('QueryService.find', () => {
  it('pages through the results and reports hasMore', async () => {
    const first = await service.find(request())
    expect(values(first.documents)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(first).toMatchObject({ firstIndex: 0, hasMore: true })
    expect(first.durationMs).toBeGreaterThanOrEqual(0)

    const last = await service.find(request({ page: 2 }))
    expect(values(last.documents)).toEqual([20, 21, 22, 23, 24])
    expect(last).toMatchObject({ firstIndex: 20, hasMore: false })

    const exact = await service.find(request({ pageSize: 25 }))
    expect(exact.hasMore).toBe(false)
  })

  it('pages within the user skip/limit', async () => {
    const query = { skip: 3, limit: 12 }
    const page0 = await service.find(request({ pageSize: 5, query }))
    expect(values(page0.documents)).toEqual([3, 4, 5, 6, 7])
    expect(page0).toMatchObject({ firstIndex: 3, hasMore: true })
    const page2 = await service.find(request({ pageSize: 5, page: 2, query }))
    expect(values(page2.documents)).toEqual([13, 14])
    expect(page2.hasMore).toBe(false)
    const page3 = await service.find(request({ pageSize: 5, page: 3, query }))
    expect(fromIpc(page3.documents)).toEqual([])
    expect(page3.hasMore).toBe(false)
    const fullPage = await service.find(request({ pageSize: 6, page: 1, query }))
    expect(values(fullPage.documents)).toEqual([9, 10, 11, 12, 13, 14])
    expect(fullPage.hasMore).toBe(false)
  })

  it('applies filter, projection and sort in shell syntax', async () => {
    const result = await service.find(
      request({
        query: {
          filter: "{ even: true, i: { $gte: NumberInt('10') } }",
          projection: '{ _id: 0, i: 1 }',
          sort: '{ i: -1 }'
        }
      })
    )
    const docs = fromIpc<Document[]>(result.documents)
    expect(docs.map((doc) => Object.keys(doc))).toEqual(docs.map(() => ['i']))
    expect(values(result.documents)).toEqual([24, 22, 20, 18, 16, 14, 12, 10])
  })

  it('preserves BSON types end to end', async () => {
    const original = {
      _id: new ObjectId(),
      int: new Int32(42),
      long: Long.fromString('9007199254740993'),
      double: new Double(5),
      fraction: new Double(0.5),
      decimal: Decimal128.fromString('1.10'),
      date: new Date('2024-03-01T10:00:00.123Z'),
      binary: new Binary(Buffer.from([1, 2, 3]), 0x80),
      uuid: new UUID('0e1c4b6a-3c9f-4d2e-8f1a-2b3c4d5e6f70'),
      nested: { list: [new Int32(1), new Double(1), Long.fromNumber(1)] }
    }
    await env.client.db(DB).collection('types').insertOne(original)
    const result = await service.find(
      request({
        collection: 'types',
        query: { filter: `{ _id: ObjectId("${original._id.toHexString()}") }`, sort: '' }
      })
    )
    expect(result.documents).toEqual(toIpc([original]))
    const decoded = fromIpc<Document[]>(result.documents)[0]!
    expect(EJSON.serialize(decoded, { relaxed: false })).toEqual(toIpc(original))
  })

  it('rejects invalid query text with the parser code', async () => {
    await expect(service.find(request({ query: { filter: '{ a: ' } }))).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.syntax
    })
    await expect(
      service.find(request({ query: { projection: '{ a: process.exit() }' } }))
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.unsupportedExpression })
  })

  it('maps server errors with the server message', async () => {
    await expect(
      service.find(request({ query: { filter: '{ $bogus: 1 }' } }))
    ).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.server,
      message: expect.stringContaining('$bogus') as unknown
    })
  })

  it('propagates not-connected errors', async () => {
    await expect(service.find(request({ connectionId: 'nope' }))).rejects.toMatchObject({
      code: 'errors:connection.notConnected'
    })
  })
})

describe('QueryService.count', () => {
  it('honours the user skip and limit', async () => {
    const base = { connectionId: TEST_CONNECTION_ID, database: DB, collection: 'items' }
    const count = (query: Partial<QueryText>): Promise<number> =>
      service
        .count({ ...base, operationId: `c-${++nextId}`, query: { ...emptyQuery, ...query } })
        .then((r) => r.count)
    expect(await count({})).toBe(25)
    expect(await count({ filter: '{ i: { $gte: 10 } }' })).toBe(15)
    expect(await count({ filter: '{ i: { $gte: 10 } }', skip: 5 })).toBe(10)
    expect(await count({ filter: '{ i: { $gte: 10 } }', limit: 3 })).toBe(3)
    expect(await count({ skip: 30 })).toBe(0)
  })
})

describe('QueryService.explain', () => {
  const explain = (collection: string) =>
    service.explain({
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      collection,
      operationId: `e-${++nextId}`,
      query: { ...emptyQuery, filter: '{ i: { $gte: 20 } }' }
    })

  it('summarises a collection scan', async () => {
    const { summary, raw } = await explain('items')
    expect(summary.isCollectionScan).toBe(true)
    expect(summary.stages).toContain('COLLSCAN')
    expect(summary.indexName).toBeUndefined()
    expect(summary).toMatchObject({ docsExamined: 25, keysExamined: 0, docsReturned: 5 })
    expect(fromIpc<Document>(raw).queryPlanner).toBeDefined()
  })

  it('summarises an index scan', async () => {
    const { summary } = await explain('indexed')
    expect(summary.isCollectionScan).toBe(false)
    expect(summary.stages).toContain('IXSCAN')
    expect(summary.indexName).toBe('i_1')
    expect(summary).toMatchObject({ docsExamined: 5, keysExamined: 5, docsReturned: 5 })
  })

  it('builds the visual plan with index details', async () => {
    const { plan } = await explain('indexed')
    expect(plan).toMatchObject({ verbosity: 'executionStats', engine: 'classic', sharded: false })
    expect(plan.root?.stage).toBe('FETCH')
    expect(plan.root?.children[0]).toMatchObject({
      stage: 'IXSCAN',
      indexName: 'i_1',
      keyPattern: '{ i: 1 }',
      nReturned: 5,
      keysExamined: 5
    })
  })

  it('asks for allPlansExecution on request', async () => {
    const { plan, raw } = await service.explain({
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      collection: 'items',
      operationId: `e-${++nextId}`,
      query: { ...emptyQuery, filter: '{ i: { $gte: 20 } }' },
      verbosity: 'allPlansExecution'
    })
    expect(plan.verbosity).toBe('allPlansExecution')
    expect(plan.root).toMatchObject({ stage: 'COLLSCAN', docsExamined: 25, nReturned: 5 })
    const stats = fromIpc<Document>(raw).executionStats as Document
    expect(stats.allPlansExecution).toBeDefined()
  })
})

describe('summarizeExplain', () => {
  it('handles classic, SBE and sharded plan shapes', () => {
    const stats = {
      nReturned: 1,
      totalKeysExamined: 2,
      totalDocsExamined: 3,
      executionTimeMillis: 4
    }
    const classic = {
      queryPlanner: {
        winningPlan: {
          stage: 'LIMIT',
          inputStage: { stage: 'FETCH', inputStage: { stage: 'IXSCAN', indexName: 'a_1' } }
        }
      },
      executionStats: stats
    }
    expect(summarizeExplain(classic)).toEqual({
      stages: ['LIMIT', 'FETCH', 'IXSCAN'],
      indexName: 'a_1',
      isCollectionScan: false,
      docsExamined: 3,
      keysExamined: 2,
      docsReturned: 1,
      executionTimeMs: 4
    })
    const sbe = {
      queryPlanner: {
        winningPlan: {
          queryPlan: {
            stage: 'OR',
            inputStages: [{ stage: 'COLLSCAN' }, { stage: 'IXSCAN', indexName: 'b_1' }]
          },
          slotBasedPlan: { stages: '...' }
        }
      },
      executionStats: { ...stats, nReturned: Long.fromNumber(7) }
    }
    expect(summarizeExplain(sbe)).toMatchObject({
      stages: ['OR', 'COLLSCAN', 'IXSCAN'],
      indexName: 'b_1',
      isCollectionScan: true,
      docsReturned: 7
    })
    const sharded = {
      queryPlanner: {
        winningPlan: { stage: 'SINGLE_SHARD', shards: [{ winningPlan: { stage: 'IDHACK' } }] }
      },
      executionStats: stats
    }
    expect(summarizeExplain(sharded)).toMatchObject({
      stages: ['SINGLE_SHARD', 'IDHACK'],
      indexName: '_id_'
    })
    expect(summarizeExplain({})).toMatchObject({
      stages: [],
      isCollectionScan: false,
      docsExamined: 0
    })
  })
})

describe('QueryService timeouts and cancellation', () => {
  const slowFilter = "{ $where: 'sleep(100) || true' }"

  it('maps MaxTimeMSExpired to errors:query.timeout', async () => {
    await expect(
      service.find(request({ maxTimeMS: 50, query: { filter: slowFilter } }))
    ).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.timeout,
      message: expect.any(String) as unknown
    })
  })

  it('uses the connection maxTimeMS when the tab sets none, and 0 disables it', async () => {
    env.provider.config = testConnectionConfig({ maxTimeMS: 50 })
    try {
      await expect(service.find(request({ query: { filter: slowFilter } }))).rejects.toMatchObject({
        code: QUERY_ERROR_CODES.timeout
      })
      const ok = await service.find(
        request({
          maxTimeMS: 0,
          pageSize: 1,
          query: { filter: "{ $where: 'sleep(30) || true' }", limit: 1 }
        })
      )
      expect(values(ok.documents)).toEqual([0])
    } finally {
      env.provider.config = testConnectionConfig()
    }
  })

  it('uses the Settings default when neither tab nor connection set a timeout', async () => {
    const withDefault = new QueryService(env.provider, { defaultMaxTimeMS: () => 50 })
    await expect(
      withDefault.find(request({ query: { filter: slowFilter } }))
    ).rejects.toMatchObject({
      code: QUERY_ERROR_CODES.timeout
    })
  })

  it('cancels a running query on the client and on the server', async () => {
    const req = request({ query: { filter: slowFilter } })
    const running = service.find(req)
    const settled = running.catch((error: unknown) => error)
    await waitFor(async () => (await serverFindsOn('items')).length > 0)
    expect(service.runningOperations()).toContain(req.operationId)
    // The comment is a server-generated nonce, never the caller's operationId.
    const [op] = await serverFindsOn('items')
    const comment = String((op?.['command'] as Document | undefined)?.['comment'])
    expect(comment).toMatch(/^mongrove:[0-9a-f-]{36}$/)
    expect(comment).not.toContain(req.operationId)

    const started = Date.now()
    await service.cancel(req.operationId)
    expect(await settled).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    expect(Date.now() - started).toBeLessThan(2000)
    expect(service.runningOperations()).not.toContain(req.operationId)
    await waitFor(async () => (await serverOpsWithComment(comment)).length === 0)
  })

  it("cancelling with someone else's operationId never reaches their operation", async () => {
    // Two users (one service each, as in server mode) on the same shared client.
    const other = new QueryService(env.provider)
    const victim = request({ query: { filter: "{ $where: 'sleep(1000) || true' }" } })
    const victimRun = other.find(victim).catch((error: unknown) => error)
    await waitFor(async () => (await serverFindsOn('items')).length > 0)
    // The attacker runs its own slow query under the victim's operationId, then cancels it.
    const own = service.find({ ...victim, collection: 'indexed' }).catch((error: unknown) => error)
    await waitFor(async () => (await serverFindsOn('indexed')).length > 0)
    await service.cancel(victim.operationId)
    expect(await own).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
    await waitFor(async () => (await serverFindsOn('indexed')).length === 0)
    // The victim's operation still runs.
    expect(await serverFindsOn('items')).toHaveLength(1)
    expect(other.runningOperations()).toContain(victim.operationId)
    await other.cancel(victim.operationId)
    expect(await victimRun).toMatchObject({ code: QUERY_ERROR_CODES.cancelled })
  })

  it('applies the maxTimeMS ceiling to "no limit" and to longer values', async () => {
    const capped = new QueryService(env.provider, { maxTimeMSCeiling: 50 })
    await expect(
      capped.find(request({ maxTimeMS: 0, query: { filter: slowFilter } }))
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.timeout })
    await expect(
      capped.find(request({ maxTimeMS: 60_000, query: { filter: slowFilter } }))
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.timeout })
  })

  it('ignores cancel of unknown or finished operations', async () => {
    await expect(service.cancel('never-started')).resolves.toBeUndefined()
    const req = request()
    await service.find(req)
    await expect(service.cancel(req.operationId)).resolves.toBeUndefined()
  })

  it('rejects a duplicate operationId while the first is running', async () => {
    const req = request({ query: { filter: "{ $where: 'sleep(20) || true' }" }, pageSize: 5 })
    const first = service.find(req)
    await expect(service.find(req)).rejects.toMatchObject({ code: IPC_ERROR_CODES.invalidRequest })
    await first
  })
})

describe('QueryService with a user without privileges (features/error-states.md)', () => {
  let server: MongoMemoryServer | undefined
  let client: MongoClient | undefined

  afterAll(async () => {
    await client?.close()
    await server?.stop()
  })

  it('maps an authorization error to notAuthorized with the server message', async () => {
    server = await MongoMemoryServer.create({
      auth: {
        enable: true,
        customRootName: 'root',
        customRootPwd: 'root-pw',
        extraUsers: [
          {
            createUser: 'monitoring',
            pwd: 'monitoring-pw',
            roles: [{ role: 'read', db: 'sales' }],
            database: 'admin'
          }
        ]
      }
    })
    client = await MongoClient.connect(server.getUri(), {
      auth: { username: 'monitoring', password: 'monitoring-pw' },
      authSource: 'admin'
    })
    const restricted = new QueryService(new FakeClientProvider(client))
    const error = await restricted
      .find(request({ database: 'secret', collection: 'keys', query: { sort: '' } }))
      .catch((e: unknown) => e)
    expect(error).toMatchObject({ code: QUERY_ERROR_CODES.notAuthorized })
    const message = (error as Error).message
    expect(parseUnauthorizedMessage(message)).toMatchObject({ command: 'find', database: 'secret' })
    await expect(
      restricted.count({
        connectionId: TEST_CONNECTION_ID,
        database: 'secret',
        collection: 'keys',
        operationId: 'count-denied',
        query: emptyQuery
      })
    ).rejects.toMatchObject({ code: QUERY_ERROR_CODES.notAuthorized })
  })
})
