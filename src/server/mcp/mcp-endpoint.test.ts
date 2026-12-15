import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { IPC } from '@shared/ipc-contract'
import type {
  CreateMcpTokenResponse,
  McpActivityEntry,
  McpConfirmRequest,
  McpStatus
} from '@shared/types/mcp'
import { MCP_MESSAGES } from '../../main/services/mcp/errors'
import { startHttpServer, type RunningServer } from '../http/server'
import {
  ALICE,
  BOB,
  CAROL,
  connectionConfig,
  createTestApp,
  eventually,
  signIn,
  type TestApp,
  type TestClient
} from '../test-support'

const SECRET = 'Sup3r-Secret-P4ssw0rd'
let mongo: MongoMemoryServer
let mongoClient: MongoClient
let port: number

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  port = Number(new URL(mongo.getUri()).port)
  mongoClient = await MongoClient.connect(mongo.getUri())
})

afterAll(async () => {
  await mongoClient.close()
  await mongo.stop()
})

let test: TestApp
let running: RunningServer
let alice: TestClient
let bob: TestClient
let carol: TestClient
let url: URL
const clients: Client[] = []

beforeEach(async () => {
  await mongoClient.db('voicelogs').dropDatabase()
  await mongoClient.db('payroll').dropDatabase()
  await mongoClient
    .db('voicelogs')
    .collection('calls')
    .insertMany([
      { customerId: 20117, recorded: false },
      { customerId: 20117, recorded: true },
      { customerId: 30001, recorded: false }
    ])
  await mongoClient.db('payroll').collection('salaries').insertOne({ amount: 1 })
  test = await createTestApp({ mcp: true }, { idleCloseMs: 100, mcpConfirmTimeoutMs: 300 })
  running = await startHttpServer(test.app, 0)
  url = new URL(`http://localhost:${running.port}/mcp`)
  alice = await signIn(test.app, ALICE)
  bob = await signIn(test.app, BOB)
  carol = await signIn(test.app, CAROL)
  await alice.call(IPC.connections.save, {
    config: connectionConfig('c1', port, {
      name: 'Staging',
      auth: { mechanism: 'none', username: 'svc_reader' }
    }),
    secrets: { password: SECRET }
  })
  await alice.call(IPC.connections.save, { config: connectionConfig('c2', port), secrets: {} })
  await alice.call(IPC.mcp.setConnectionSettings, {
    connectionId: 'c1',
    settings: {
      level: 'readwrite',
      databases: { mode: 'selected', names: ['voicelogs'] },
      confirmWrites: true
    }
  })
  await alice.call(IPC.admin.setAssignment, {
    subject: { kind: 'user', sub: 'bob' },
    connectionId: 'c1',
    access: 'readwrite'
  })
  await alice.call(IPC.admin.setAssignment, {
    subject: { kind: 'user', sub: 'carol' },
    connectionId: 'c1',
    access: 'read'
  })
})

afterEach(async () => {
  for (const client of clients.splice(0)) await client.close().catch(() => undefined)
  await running.close()
  await test.cleanup()
})

async function patFor(user: TestClient, readOnly = false): Promise<string> {
  const created = await user.call<CreateMcpTokenResponse>(IPC.mcp.createToken, {
    name: 'Laptop',
    expiresInDays: 30,
    connectionIds: null,
    readOnly
  })
  return created.value
}

async function mcpClient(token: string): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }
  })
  const client = new Client({ name: 'Integration test', version: '1.2.3' })
  await client.connect(transport)
  clients.push(client)
  return client
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {}
): Promise<{ text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[]).map((c) => c.text).join('\n')
  return { text, isError: result.isError === true }
}

const insertArgs = {
  connection: 'c1',
  database: 'voicelogs',
  collection: 'calls',
  documents: [{ customerId: 1, note: 'from MCP' }],
  reason: 'Test insert'
}

describe('/mcp authentication', () => {
  it('answers 401 with WWW-Authenticate pointing to the resource metadata', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    })
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toBe(
      'Bearer resource_metadata="http://localhost:8080/.well-known/oauth-protected-resource/mcp"'
    )
    const invalid = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer mgv_pat_nope', 'Content-Type': 'application/json' },
      body: '{}'
    })
    expect(invalid.status).toBe(401)
    expect(invalid.headers.get('www-authenticate')).toContain('error="invalid_token"')
  })

  it('answers 503 while the admin switch is off', async () => {
    const token = await patFor(bob)
    await alice.call(IPC.mcp.setEnabled, { enabled: false })
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{}'
    })
    expect(response.status).toBe(503)
    const status = await bob.call<McpStatus>(IPC.mcp.status)
    expect(status).toEqual({
      enabled: false,
      endpointUrl: 'http://localhost:8080/mcp',
      secure: false
    })
  })
})

describe('MCP tools over Streamable HTTP with a personal token', () => {
  it('lists the connections and finds documents as the user, without secrets', async () => {
    const client = await mcpClient(await patFor(bob))
    const list = await call(client, 'list_connections')
    expect(JSON.parse(list.text)).toEqual({
      connections: [{ id: 'c1', name: 'Staging', environment: 'none', access: 'readwrite' }]
    })
    const databases = await call(client, 'list_databases', { connection: 'c1' })
    expect(JSON.parse(databases.text)).toMatchObject({ databases: [{ name: 'voicelogs' }] })
    const found = await call(client, 'find', {
      connection: 'c1',
      database: 'voicelogs',
      collection: 'calls',
      filter: { customerId: 20117 }
    })
    expect(JSON.parse(found.text)).toMatchObject({ returned: 2 })
    const hidden = await call(client, 'find', {
      connection: 'c1',
      database: 'payroll',
      collection: 'salaries'
    })
    expect(hidden).toEqual({ isError: true, text: MCP_MESSAGES.databaseNotFound })
    const everything = JSON.stringify([list, databases, found, hidden])
    for (const secret of [SECRET, 'svc_reader', '127.0.0.1', 'payroll']) {
      expect(everything).not.toContain(secret)
    }
    // Recorded with the client that initialised the session.
    const activity = await alice.call<McpActivityEntry[]>(IPC.mcp.listActivity, { sub: 'bob' })
    expect(activity[0]).toMatchObject({
      sub: 'bob',
      client: 'Integration test 1.2.3',
      tokenKind: 'pat',
      tool: 'find',
      outcome: 'error'
    })
    const tokens = await bob.call<{ lastUsedBy: string | null }[]>(IPC.mcp.listTokens)
    expect(tokens[0]?.lastUsedBy).toBe('Integration test 1.2.3')
  })

  it('refuses a write to a read-only user', async () => {
    const client = await mcpClient(await patFor(carol))
    expect(await call(client, 'insert_documents', insertArgs)).toEqual({
      isError: true,
      text: MCP_MESSAGES.readOnly
    })
  })

  it('a read-only token cannot write either', async () => {
    const client = await mcpClient(await patFor(bob, true))
    expect(await call(client, 'insert_documents', insertArgs)).toEqual({
      isError: true,
      text: MCP_MESSAGES.readOnly
    })
  })

  it('a write waits for the confirmation in the browser: allow', async () => {
    const client = await mcpClient(await patFor(bob))
    const pending = call(client, 'insert_documents', insertArgs)
    let request: McpConfirmRequest | undefined
    await eventually(() => {
      request = bob.socket.events('mcp:confirmRequest')[0] as McpConfirmRequest | undefined
      expect(request).toBeDefined()
    })
    expect(request).toMatchObject({
      client: 'Integration test 1.2.3',
      tool: 'insert_documents',
      connectionName: 'Staging',
      database: 'voicelogs',
      collection: 'calls',
      affected: 1,
      reason: 'Test insert',
      canTrust: true
    })
    expect(carol.socket.events('mcp:confirmRequest')).toEqual([])
    await bob.call(IPC.mcp.answerConfirmation, {
      id: request?.id,
      decision: 'allow',
      trust: false
    })
    const result = await pending
    expect(result.isError).toBe(false)
    expect(JSON.parse(result.text)).toMatchObject({ insertedCount: 1 })
    expect(
      await mongoClient.db('voicelogs').collection('calls').countDocuments({ customerId: 1 })
    ).toBe(1)
    expect(bob.socket.events('mcp:confirmClosed')).toEqual([{ id: request?.id }])
  })

  it('deny, timeout and no open tab change nothing', async () => {
    const client = await mcpClient(await patFor(bob))
    const denied = call(client, 'insert_documents', insertArgs)
    await eventually(() => expect(bob.socket.events('mcp:confirmRequest')).toHaveLength(1))
    const request = bob.socket.events('mcp:confirmRequest')[0] as McpConfirmRequest
    await bob.call(IPC.mcp.answerConfirmation, { id: request.id, decision: 'deny', trust: false })
    expect(await denied).toEqual({ isError: true, text: MCP_MESSAGES.deniedByUser })

    // Nobody answers: denied at the deadline (300 ms in this test).
    expect(await call(client, 'insert_documents', insertArgs)).toEqual({
      isError: true,
      text: MCP_MESSAGES.deniedTimeout
    })

    // No open tab: denied at once.
    test.app.hub.remove(bob.socket.id)
    expect(await call(client, 'insert_documents', insertArgs)).toEqual({
      isError: true,
      text: MCP_MESSAGES.deniedNoSession
    })
    expect(
      await mongoClient.db('voicelogs').collection('calls').countDocuments({ customerId: 1 })
    ).toBe(0)
  })

  it('revocations apply to the next call: group access, token, removed user', async () => {
    const dave = await signIn(test.app, { sub: 'dave', name: 'Dave', isAdmin: false })
    await alice.call(IPC.admin.saveGroup, { id: 'dba', name: 'DBA' })
    await alice.call(IPC.admin.setGroupMembers, { id: 'dba', members: ['dave'] })
    await alice.call(IPC.admin.setAssignment, {
      subject: { kind: 'group', id: 'dba' },
      connectionId: 'c1',
      access: 'read'
    })
    const client = await mcpClient(await patFor(dave))
    expect(JSON.parse((await call(client, 'list_connections')).text)).toMatchObject({
      connections: [{ id: 'c1', access: 'read' }]
    })
    await alice.call(IPC.admin.setGroupMembers, { id: 'dba', members: [] })
    expect(JSON.parse((await call(client, 'list_connections')).text)).toEqual({ connections: [] })
    expect(
      await call(client, 'count', { connection: 'c1', database: 'voicelogs', collection: 'calls' })
    ).toEqual({
      isError: true,
      text: MCP_MESSAGES.connectionNotFound
    })

    // The connection's MCP level is the ceiling, even for admins.
    const admin = await mcpClient(await patFor(alice))
    await alice.call(IPC.mcp.setConnectionSettings, {
      connectionId: 'c1',
      settings: { level: 'read', databases: { mode: 'all', names: [] }, confirmWrites: true }
    })
    expect(await call(admin, 'insert_documents', insertArgs)).toEqual({
      isError: true,
      text: MCP_MESSAGES.readOnly
    })

    // A revoked token stops working at once; so do the tokens of a removed user.
    const bobToken = await patFor(bob)
    await mcpClient(bobToken)
    await alice.call(IPC.admin.removeUser, { sub: 'bob' })
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bobToken}`, 'Content-Type': 'application/json' },
      body: '{}'
    })
    expect(response.status).toBe(401)
    expect(test.app.credentials.listTokens('bob')).toEqual([])
  })

  it('production connections need the name typed to allow writes', async () => {
    const prod = connectionConfig('p1', port, { name: 'Billing' })
    prod.appearance.environment = 'production'
    await alice.call(IPC.connections.save, { config: prod, secrets: {} })
    const settings = {
      level: 'readwrite',
      databases: { mode: 'all', names: [] },
      confirmWrites: false
    }
    const refused = await alice.invoke(IPC.mcp.setConnectionSettings, {
      connectionId: 'p1',
      settings
    })
    expect(refused).toMatchObject({ ok: false, error: { code: 'errors:mcp.confirmName' } })
    const saved = await alice.call<{ config: { mcp: { confirmWrites: boolean } } }>(
      IPC.mcp.setConnectionSettings,
      { connectionId: 'p1', settings, confirmName: 'Billing' }
    )
    expect(saved.config.mcp.confirmWrites).toBe(true)
    expect(
      await bob.invoke(IPC.mcp.setConnectionSettings, { connectionId: 'p1', settings })
    ).toMatchObject({ ok: false, error: { code: 'errors:auth.forbidden' } })
  })
})
