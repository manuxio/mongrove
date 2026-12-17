import { mkdtemp, rm } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { createConnection, createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ConnectionConfig, Environment } from '@shared/types/connection'
import type {
  McpClientApprovalRequest,
  McpConfirmRequest,
  McpConnectionSettings,
  McpDesktopStatus
} from '@shared/types/mcp'
import { HistoryService } from '../../history/history-service'
import { testConnectionConfig } from '../../query/test-support'
import { fakeEncryptor } from '../../secrets/fake-encryptor'
import { MCP_MESSAGES } from '../errors'
import { SCHEMA_RESOURCE_TEMPLATE } from '../mcp-server'
import { DesktopMcpService } from './desktop-mcp-service'
import { DesktopPrompts } from './desktop-prompts'
import { McpDesktopSettingsStore } from './desktop-settings'
import { MCP_NO_CONNECTION_ID, historyAuditSink, historyPort } from './history-bridge'
import { BRIDGE_AUTH_PREFIX, loadBridgeSecret, mcpPipePath } from './pipe-server'
import type { PromptTarget } from './prompt-queue'
import { DESKTOP_MESSAGES } from './session-hub'

const USERNAME = 'reporting_reader'

let mongo: MongoMemoryServer
let mongoClient: MongoClient
let mongoPort: number

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  mongoPort = Number(new URL(mongo.getUri()).port)
  mongoClient = await MongoClient.connect(mongo.getUri())
})

afterAll(async () => {
  await mongoClient.close()
  await mongo.stop()
})

function mcp(
  level: McpConnectionSettings['level'],
  mode: 'all' | 'selected',
  names: string[],
  confirmWrites = true,
  queryHistory = false
): McpConnectionSettings {
  return { level, databases: { mode, names }, confirmWrites, queryHistory }
}

function config(
  id: string,
  environment: Environment,
  settings: McpConnectionSettings | undefined
): ConnectionConfig {
  const base = testConnectionConfig({
    id,
    name: `Conn ${id}`,
    hosts: [{ host: '127.0.0.1', port: mongoPort }],
    auth: { mechanism: 'DEFAULT', username: USERNAME }
  })
  base.appearance.environment = environment
  if (settings) base.mcp = settings
  return base
}

/** A port nobody listens on right now. */
async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

/** Answers prompts as the user would: `respond` decides, `undefined` = no answer. */
class AutoTarget<R extends { id: string }> implements PromptTarget<R> {
  shown: R[] = []
  respond: ((request: R) => void) | undefined
  show(request: R): boolean {
    this.shown.push(request)
    queueMicrotask(() => this.respond?.(request))
    return true
  }
  closed(): void {}
}

interface Env {
  dir: string
  configs: ConnectionConfig[]
  settings: McpDesktopSettingsStore
  prompts: DesktopPrompts
  confirmTarget: AutoTarget<McpConfirmRequest>
  approvalTarget: AutoTarget<McpClientApprovalRequest>
  history: HistoryService
  service: DesktopMcpService
  statuses: McpDesktopStatus[]
  port: number
  url: string
  clients: Client[]
  connect(name?: string, token?: string): Promise<Client>
  call(
    client: Client,
    name: string,
    args?: Record<string, unknown>
  ): Promise<{ text: string; isError: boolean }>
  outputs: string[]
}

let env: Env

beforeEach(async () => {
  await mongoClient.db('shop').dropDatabase()
  await mongoClient.db('logs').dropDatabase()
  await mongoClient
    .db('shop')
    .collection('orders')
    .insertMany(
      Array.from({ length: 30 }, (_, n) => ({ n, item: `item-${n}`, note: 'x'.repeat(2000) }))
    )
  await mongoClient.db('logs').collection('events').insertOne({ at: new Date() })

  const dir = await mkdtemp(join(tmpdir(), 'mongrove-mcp-desktop-'))
  const configs = [
    config('c-hidden', 'test', mcp('hidden', 'all', [])),
    config('c-unset', 'test', undefined),
    config('c-read', 'test', mcp('read', 'selected', ['shop'], true, true)),
    config('c-read-all', 'development', mcp('read', 'all', [])),
    config('c-rw', 'development', mcp('readwrite', 'all', [], false)),
    config('c-prod', 'production', mcp('readwrite', 'selected', ['shop'], false))
  ]
  const settings = new McpDesktopSettingsStore(dir, fakeEncryptor())
  await settings.load()
  const confirmTarget = new AutoTarget<McpConfirmRequest>()
  const approvalTarget = new AutoTarget<McpClientApprovalRequest>()
  const prompts = new DesktopPrompts(
    { confirm: confirmTarget, approval: approvalTarget },
    { timeoutMs: 200 }
  )
  // By default the user allows new clients and confirms writes.
  approvalTarget.respond = (request) => prompts.answerApproval({ id: request.id, allow: true })
  confirmTarget.respond = (request) =>
    prompts.answerConfirmation({ id: request.id, decision: 'allow', trust: false })
  const history = new HistoryService(dir)
  await history.load()
  const statuses: McpDesktopStatus[] = []
  const service = new DesktopMcpService({
    version: '0.0.0-test',
    settings,
    prompts,
    connections: {
      list: () => configs,
      require: (id) => {
        const found = configs.find((c) => c.id === id)
        if (!found) throw new Error('not found')
        return found
      },
      connect: (id) => Promise.resolve({ connectionId: id, state: 'connected' }),
      getClient: () => mongoClient
    },
    audit: historyAuditSink(history, () => configs),
    history: historyPort(history),
    pipePath: mcpPipePath(dir),
    pipeSecret: () => loadBridgeSecret(dir),
    stdioCommand: () => ({
      command: 'mongrove',
      args: ['bridge.js', 'socket'],
      env: { ELECTRON_RUN_AS_NODE: '1' }
    }),
    onChange: (status) => statuses.push(status)
  })
  const port = await freePort()
  await service.update({ enabled: true, port })
  const url = `http://127.0.0.1:${port}/mcp`
  const outputs: string[] = []
  const clients: Client[] = []
  env = {
    dir,
    configs,
    settings,
    prompts,
    confirmTarget,
    approvalTarget,
    history,
    service,
    statuses,
    port,
    url,
    clients,
    outputs,
    async connect(name = 'Test client', token = settings.token()) {
      const client = new Client({ name, version: '1.0' })
      const transport = new StreamableHTTPClientTransport(new URL(url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } }
      })
      await client.connect(transport)
      clients.push(client)
      return client
    },
    async call(client, name, args = {}) {
      const result = await client.callTool({ name, arguments: args })
      const content = result.content as { type: string; text: string }[]
      const text = content.map((part) => part.text).join('\n')
      outputs.push(text)
      return { text, isError: result.isError === true }
    }
  }
})

afterEach(async () => {
  for (const client of env.clients) await client.close().catch(() => undefined)
  await env.service.stop()
  await env.history.flush()
  await rm(env.dir, { recursive: true, force: true })
  // Nothing returned to a client ever names the host, port or user of a connection.
  for (const output of env.outputs) {
    expect(output).not.toContain(USERNAME)
    expect(output).not.toContain(`127.0.0.1:${mongoPort}`)
    expect(output).not.toContain('mongodb://')
  }
})

/** A raw HTTP request (to set Host / Origin, which fetch does not allow). */
function raw(
  headers: Record<string, string>,
  path = '/mcp',
  body = '{}'
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port: env.port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...headers
        }
      },
      (res) => {
        let text = ''
        res.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text }))
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

describe('HTTP transport', () => {
  it('runs on 127.0.0.1 and reports its state', () => {
    const status = env.service.status()
    expect(status).toMatchObject({
      enabled: true,
      state: 'running',
      error: null,
      endpointUrl: env.url,
      tokenHint: env.settings.token().slice(-4),
      tokenPersistent: true,
      stdio: {
        command: 'mongrove',
        args: ['bridge.js', 'socket'],
        env: { ELECTRON_RUN_AS_NODE: '1' }
      }
    })
    expect(JSON.stringify(status)).not.toContain(env.settings.token())
  })

  it('needs the bearer token, and a rotated token replaces the old one', async () => {
    const auth = `Bearer ${env.settings.token()}`
    expect((await raw({})).status).toBe(401)
    expect((await raw({ Authorization: 'Bearer mgv_wrong' })).status).toBe(401)
    expect((await raw({ Authorization: auth }, '/other')).status).toBe(404)
    const old = env.settings.token()
    await env.service.rotateToken()
    await expect(env.connect('Test client', old)).rejects.toThrow()
    const client = await env.connect()
    expect((await env.call(client, 'list_connections')).isError).toBe(false)
  })

  it('refuses foreign Host and Origin headers (DNS rebinding)', async () => {
    const auth = `Bearer ${env.settings.token()}`
    expect((await raw({ Authorization: auth, Host: `evil.example:${env.port}` })).status).toBe(403)
    expect((await raw({ Authorization: auth, Host: `127.0.0.1:${env.port + 1}` })).status).toBe(403)
    expect((await raw({ Authorization: auth, Origin: 'https://evil.example' })).status).toBe(403)
    expect((await raw({ Authorization: auth, Origin: 'null' })).status).toBe(403)
    // The server's own origin and no origin are accepted (then: no session → 400).
    expect(
      (await raw({ Authorization: auth, Origin: `http://localhost:${env.port}` })).status
    ).toBe(400)
    expect((await raw({ Authorization: auth, Host: `localhost:${env.port}` })).status).toBe(400)
  })

  it('reports a port in use', async () => {
    const blocker: Server = createServer()
    const port = await freePort()
    await new Promise<void>((resolve) => blocker.listen(port, '127.0.0.1', resolve))
    try {
      const status = await env.service.update({ port })
      expect(status).toMatchObject({ state: 'error', error: 'portInUse' })
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()))
    }
    expect((await env.service.update({ enabled: false })).state).toBe('off')
  })
})

describe('clients', () => {
  it('asks once for a new client and remembers it', async () => {
    const client = await env.connect('Claude Code')
    expect(env.approvalTarget.shown).toHaveLength(1)
    expect(env.approvalTarget.shown[0]).toMatchObject({
      client: 'Claude Code',
      version: '1.0',
      transport: 'http'
    })
    expect(env.settings.isAllowed('Claude Code')).toBe(true)
    expect(env.service.status().connected).toEqual(['Claude Code'])
    expect((await env.call(client, 'list_connections')).isError).toBe(false)
    await env.connect('Claude Code')
    expect(env.approvalTarget.shown).toHaveLength(1)
  })

  it('refuses a client the user denies, or does not answer', async () => {
    env.approvalTarget.respond = (request) =>
      env.prompts.answerApproval({ id: request.id, allow: false })
    await expect(env.connect('Unknown tool')).rejects.toThrow(/not allowed/)
    env.approvalTarget.respond = undefined
    await expect(env.connect('Silent tool')).rejects.toThrow(/not allowed/)
    expect(env.settings.get().clients).toEqual([])
  })

  it('cuts off a revoked client', async () => {
    const client = await env.connect('Claude Code')
    await env.service.revokeClient('Claude Code')
    expect(env.settings.isAllowed('Claude Code')).toBe(false)
    await expect(env.call(client, 'list_connections')).rejects.toThrow()
    expect(env.service.status().connected).toEqual([])
  })

  it('pause refuses every call and every new client', async () => {
    const client = await env.connect()
    await env.service.update({ paused: true })
    const paused = await env.call(client, 'find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders'
    })
    expect(paused).toEqual({ text: DESKTOP_MESSAGES.paused, isError: true })
    await expect(env.connect('New client')).rejects.toThrow(/paused/)
    expect(env.approvalTarget.shown).toHaveLength(1)
    await env.service.update({ paused: false })
    expect(
      (
        await env.call(client, 'count', {
          connection: 'c-read',
          database: 'shop',
          collection: 'orders'
        })
      ).text
    ).toContain('30')
  })
})

describe('access', () => {
  it('applies levels, production rules and exposed databases', async () => {
    const client = await env.connect()
    const list = JSON.parse((await env.call(client, 'list_connections')).text) as {
      connections: { id: string; access: string }[]
    }
    expect(list.connections.map((c) => [c.id, c.access])).toEqual([
      ['c-read', 'read'],
      ['c-read-all', 'read'],
      ['c-rw', 'readwrite'],
      ['c-prod', 'readwrite']
    ])
    const find = (
      connection: string,
      database: string
    ): Promise<{ text: string; isError: boolean }> =>
      env.call(client, 'count', { connection, database, collection: 'orders' })

    expect(await find('c-hidden', 'shop')).toEqual({
      text: MCP_MESSAGES.connectionNotFound,
      isError: true
    })
    expect(await find('Conn c-hidden', 'shop')).toMatchObject({ isError: true })
    expect(await find('c-unset', 'shop')).toMatchObject({ isError: true })
    expect((await find('c-read', 'shop')).isError).toBe(false)
    expect(await find('c-read', 'logs')).toEqual({
      text: MCP_MESSAGES.databaseNotFound,
      isError: true
    })
    // "All" leaves out admin, local and config.
    expect((await find('c-read-all', 'logs')).isError).toBe(false)
    expect(await find('c-read-all', 'admin')).toEqual({
      text: MCP_MESSAGES.databaseNotFound,
      isError: true
    })
    const databases = (await env.call(client, 'list_databases', { connection: 'c-read' })).text
    expect(databases).toContain('shop')
    expect(databases).not.toContain('logs')

    const insert = (connection: string): Promise<{ text: string; isError: boolean }> =>
      env.call(client, 'insert_documents', {
        connection,
        database: 'shop',
        collection: 'orders',
        documents: [{ n: 100 }]
      })
    expect(await insert('c-read')).toEqual({ text: MCP_MESSAGES.readOnly, isError: true })
    // Read and write without confirmation: written at once.
    expect((await insert('c-rw')).isError).toBe(false)
    expect(env.confirmTarget.shown).toHaveLength(0)
    // Production: always confirmed (even with confirmation turned off), never trusted.
    expect((await insert('c-prod')).isError).toBe(false)
    expect(env.confirmTarget.shown).toHaveLength(1)
    expect(env.confirmTarget.shown[0]).toMatchObject({
      client: 'Test client',
      tool: 'insert_documents',
      connectionId: 'c-prod',
      environment: 'production',
      canTrust: false
    })
  })

  it('denies writes the user denies or does not answer in time', async () => {
    const client = await env.connect()
    const del = (): Promise<{ text: string; isError: boolean }> =>
      env.call(client, 'delete_documents', {
        connection: 'c-prod',
        database: 'shop',
        collection: 'orders',
        filter: { n: { $lt: 5 } },
        many: true
      })
    env.confirmTarget.respond = (request) =>
      env.prompts.answerConfirmation({ id: request.id, decision: 'deny', trust: false })
    expect(await del()).toEqual({ text: MCP_MESSAGES.deniedByUser, isError: true })
    env.confirmTarget.respond = undefined
    expect(await del()).toEqual({ text: MCP_MESSAGES.deniedTimeout, isError: true })
    expect(env.confirmTarget.shown[0]?.affected).toBe(5)
    expect(await mongoClient.db('shop').collection('orders').countDocuments()).toBe(30)
    env.confirmTarget.respond = (request) =>
      env.prompts.answerConfirmation({ id: request.id, decision: 'allow', trust: false })
    expect((await del()).isError).toBe(false)
    expect(await mongoClient.db('shop').collection('orders').countDocuments()).toBe(25)
  })

  it('enforces the limits of the settings', async () => {
    const client = await env.connect()
    await env.service.update({ limits: { maxDocuments: 3 } })
    const found = await env.call(client, 'find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      projection: { note: 0 },
      limit: 100
    })
    expect(found.text.match(/"item-/g)).toHaveLength(3)
    await env.service.update({ limits: { maxDocuments: 500, maxResponseBytes: 16 * 1024 } })
    const big = await env.call(client, 'find', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders',
      limit: 30
    })
    expect(big.text).toContain('truncated')
    expect(Buffer.byteLength(big.text)).toBeLessThanOrEqual(17 * 1024)
  })
})

describe('resources, history and audit', () => {
  it('serves the schema resource within the access rules', async () => {
    const client = await env.connect()
    const uri = SCHEMA_RESOURCE_TEMPLATE.replace('{connection}', 'c-read')
      .replace('{database}', 'shop')
      .replace('{collection}', 'orders')
    const result = await client.readResource({ uri })
    const first = result.contents[0] as { text: string }
    expect(first.text).toContain('"item"')
    await expect(client.readResource({ uri: uri.replace('c-read', 'c-hidden') })).rejects.toThrow(
      /not found or not exposed/
    )
    const templates = await client.listResourceTemplates()
    expect(templates.resourceTemplates.map((t) => t.uriTemplate)).toEqual([
      SCHEMA_RESOURCE_TEMPLATE
    ])
  })

  it('records calls in the query history and offers query_history', async () => {
    env.history.add({
      type: 'find',
      connectionId: 'c-read',
      connectionName: 'Conn c-read',
      environment: 'test',
      database: 'shop',
      collection: 'orders',
      query: { filter: '{ n: { $gt: 3 } }', projection: '', sort: '', skip: 0, limit: 20 },
      text: null,
      durationMs: 3,
      resultCount: 20,
      hasMore: true,
      outcome: 'success',
      error: null
    })
    const client = await env.connect('Claude Code')
    await env.call(client, 'list_connections')
    await env.call(client, 'count', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders'
    })
    await env.call(client, 'count', { connection: 'c-hidden', database: 'shop', collection: 'x' })
    const tools = await client.listTools()
    expect(tools.tools.map((t) => t.name)).toContain('query_history')
    const recent = await env.call(client, 'query_history', {
      connection: 'c-read',
      database: 'shop',
      collection: 'orders'
    })
    expect(recent.text).toContain('{ n: { $gt: 3 } }')
    expect(recent.text).not.toContain('"mcp"')

    const mcpEntries = env.history.list().filter((entry) => entry.type === 'mcp')
    // Every call is recorded: list_connections (no connection) under "mcp".
    expect(mcpEntries.map((e) => [e.mcp?.tool, e.connectionId, e.outcome])).toEqual([
      ['query_history', 'c-read', 'success'],
      ['count', 'c-hidden', 'error'],
      ['count', 'c-read', 'success'],
      ['list_connections', MCP_NO_CONNECTION_ID, 'success']
    ])
    // The full arguments are identified by their hash.
    expect(mcpEntries[0]?.text).toMatch(/\/\/ arguments: sha256 [0-9a-f]{64} \(\d+ characters\)/)
    // Opt-in per connection: c-read-all never turned it on.
    const refused = await env.call(client, 'query_history', {
      connection: 'c-read-all',
      database: 'shop',
      collection: 'orders'
    })
    expect(refused.isError).toBe(true)
    expect(refused.text).toMatch(/not enabled for this connection/)
    expect(refused.text).not.toContain('{ n: { $gt: 3 } }')
    expect(mcpEntries[2]).toMatchObject({
      connectionName: 'Conn c-read',
      database: 'shop',
      collection: 'orders',
      mcp: { client: 'Claude Code', outcome: 'ok' }
    })
  })
})

describe('stdio socket', () => {
  it('serves MCP over the local socket of the launcher, after approval', async () => {
    const socket = createConnection(mcpPipePath(env.dir))
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('error', reject)
    })
    const lines: unknown[] = []
    let buffer = ''
    const waiters: (() => void)[] = []
    socket.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      let index: number
      while ((index = buffer.indexOf('\n')) !== -1) {
        lines.push(JSON.parse(buffer.slice(0, index)))
        buffer = buffer.slice(index + 1)
        waiters.splice(0).forEach((wake) => wake())
      }
    })
    const response = async (id: number): Promise<{ result?: unknown; error?: unknown }> => {
      for (;;) {
        const found = lines.find((line) => (line as { id?: number }).id === id)
        if (found) return found
        await new Promise<void>((resolve) => waiters.push(resolve))
      }
    }
    const send = (message: unknown): boolean => socket.write(`${JSON.stringify(message)}\n`)
    // The launcher's secret comes first, here in the same write as the first message.
    socket.write(`${BRIDGE_AUTH_PREFIX}${loadBridgeSecret(env.dir)}\n`)
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'Claude Desktop', version: '0.9' }
      }
    })
    expect((await response(1)).result).toMatchObject({ serverInfo: { name: 'mongrove' } })
    expect(env.approvalTarget.shown[0]).toMatchObject({
      client: 'Claude Desktop',
      transport: 'stdio'
    })
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (await response(2)).result as { tools: { name: string }[] }
    expect(tools.tools.map((t) => t.name)).toContain('find')
    expect(env.service.status().connected).toEqual(['Claude Desktop'])
    socket.destroy()
  })

  it.each([
    ['no secret', ''],
    ['a wrong secret', `${BRIDGE_AUTH_PREFIX}${'0'.repeat(64)}\n`]
  ])('closes a connection that sends %s', async (_label, first) => {
    const socket = createConnection(mcpPipePath(env.dir))
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('error', reject)
    })
    const received: Buffer[] = []
    socket.on('data', (chunk: Buffer) => received.push(chunk))
    socket.on('error', () => undefined)
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))
    socket.write(
      `${first}${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'Intruder', version: '1' }
        }
      })}\n`
    )
    await closed
    expect(Buffer.concat(received).length).toBe(0)
    expect(env.approvalTarget.shown.some((q) => q.client === 'Intruder')).toBe(false)
  })
})
