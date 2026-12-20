import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { McpActivityEntry, McpConfirmRequest } from '@shared/types/mcp'
import type { McpCaller, McpConfirmQuestion } from '../../main/services/mcp/types'
import { BOB, CAROL, FakeSocket } from '../test-support'
import { SocketHub } from '../ws/socket-hub'
import { AUDIT_FILE, AUDIT_ROTATED_FILE, McpAuditLog } from './audit-log'
import { McpConfirmBroker } from './confirm-broker'

const caller: McpCaller = { sub: 'bob', client: 'Claude Code', tokenKind: 'pat', trustKey: 'k' }
const question: McpConfirmQuestion = {
  client: 'Claude Code',
  tool: 'insert_documents',
  connectionId: 'c1',
  connectionName: 'Orders',
  environment: 'test',
  color: null,
  database: 'shop',
  collection: 'orders',
  operation: 'db.orders.insertMany([])',
  affected: 1,
  warning: null,
  samples: [],
  reason: null,
  canTrust: true
}

function requests(socket: FakeSocket): McpConfirmRequest[] {
  return socket.events('mcp:confirmRequest') as McpConfirmRequest[]
}

describe('McpConfirmBroker', () => {
  it('denies at once without an open tab', async () => {
    const broker = new McpConfirmBroker(new SocketHub())
    await expect(broker.confirm(question, caller)).resolves.toEqual({ outcome: 'noSession' })
    await expect(broker.confirm(question, { ...caller, sub: null })).resolves.toEqual({
      outcome: 'noSession'
    })
  })

  it("asks the user's most recently active tab and resolves with the answer", async () => {
    const hub = new SocketHub()
    const older = new FakeSocket(1, 's1', BOB)
    const newer = new FakeSocket(2, 's2', BOB)
    const other = new FakeSocket(3, 's3', CAROL)
    older.lastActiveAt = 2000
    newer.lastActiveAt = 1000
    for (const socket of [older, newer, other]) hub.add(socket)
    const broker = new McpConfirmBroker(hub, { now: () => 10_000 })
    const pending = broker.confirm(question, caller)
    expect(requests(older)).toHaveLength(1)
    expect(requests(newer)).toEqual([])
    expect(requests(other)).toEqual([])
    const request = requests(older)[0]
    expect(request?.expiresAt).toBe(new Date(70_000).toISOString())
    await expect(
      broker.answer('carol', { id: request?.id ?? '', decision: 'allow', trust: false })
    ).rejects.toThrow()
    await broker.answer('bob', { id: request?.id ?? '', decision: 'allow', trust: true })
    await expect(pending).resolves.toEqual({ outcome: 'allowed', trust: true })
    expect(older.events('mcp:confirmClosed')).toEqual([{ id: request?.id }])
    expect(newer.events('mcp:confirmClosed')).toEqual([{ id: request?.id }])
    expect(other.events('mcp:confirmClosed')).toEqual([])
    await expect(
      broker.answer('bob', { id: request?.id ?? '', decision: 'deny', trust: false })
    ).rejects.toThrow()
  })

  it('shows one request at a time, each with its own deadline, and times out', async () => {
    const hub = new SocketHub()
    const socket = new FakeSocket(1, 's1', BOB)
    hub.add(socket)
    const broker = new McpConfirmBroker(hub, { timeoutMs: 30 })
    const first = broker.confirm(question, caller)
    const second = broker.confirm({ ...question, tool: 'delete_documents' }, caller)
    expect(requests(socket).map((r) => r.tool)).toEqual(['insert_documents'])
    await broker.answer('bob', {
      id: requests(socket)[0]?.id ?? '',
      decision: 'deny',
      trust: false
    })
    await expect(first).resolves.toEqual({ outcome: 'denied' })
    expect(requests(socket).map((r) => r.tool)).toEqual(['insert_documents', 'delete_documents'])
    await expect(second).resolves.toEqual({ outcome: 'timeout' })
    expect(broker.pendingCount()).toBe(0)
  })

  it('moves a shown request to another tab when its tab closes, and denies with none left', async () => {
    const hub = new SocketHub()
    const a = new FakeSocket(1, 's1', BOB)
    const b = new FakeSocket(2, 's2', BOB)
    a.lastActiveAt = 2
    b.lastActiveAt = 1
    hub.add(a)
    hub.add(b)
    const broker = new McpConfirmBroker(hub)
    const pending = broker.confirm(question, caller)
    hub.remove(1)
    broker.socketClosed(1)
    expect(requests(b)).toHaveLength(1)
    hub.remove(2)
    broker.socketClosed(2)
    await expect(pending).resolves.toEqual({ outcome: 'noSession' })
  })
})

describe('McpAuditLog', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
  })

  const entry = (n: number, overrides: Partial<McpActivityEntry> = {}): McpActivityEntry => ({
    at: new Date(n * 1000).toISOString(),
    sub: n % 2 === 0 ? 'bob' : 'carol',
    client: 'Claude Code',
    tokenKind: 'pat',
    tool: n % 3 === 0 ? 'find' : 'count',
    connectionId: 'c1',
    database: 'shop',
    collection: 'orders',
    args: '{}',
    durationMs: 1,
    resultBytes: 10,
    outcome: n % 5 === 0 ? 'error' : 'ok',
    ...overrides
  })

  it('appends JSON lines, rotates, reloads and filters newest first', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mongrove-audit-'))
    dirs.push(dir)
    const log = new McpAuditLog(dir, 2000)
    await log.load()
    for (let n = 1; n <= 30; n++) log.record(entry(n))
    await log.flush()
    expect(await log.fileSize()).toBeLessThanOrEqual(2000)
    const rotated = await readFile(join(dir, AUDIT_ROTATED_FILE), 'utf8')
    const current = await readFile(join(dir, AUDIT_FILE), 'utf8')
    expect(rotated.split('\n').filter(Boolean).length).toBeGreaterThan(0)
    expect(current.split('\n').filter(Boolean).length).toBeGreaterThan(0)

    expect(log.query({ limit: 3 }).map((e) => e.at)).toEqual([
      entry(30).at,
      entry(29).at,
      entry(28).at
    ])
    expect(
      log.query({ sub: 'bob', tool: 'find' }).every((e) => e.sub === 'bob' && e.tool === 'find')
    ).toBe(true)
    expect(log.query({ outcome: 'error' }).map((e) => e.outcome)).toEqual(
      expect.arrayContaining(['error'])
    )

    const reloaded = new McpAuditLog(dir, 2000)
    await reloaded.load()
    expect(reloaded.query({ limit: 1 })[0]?.at).toBe(entry(30).at)
  })
})
