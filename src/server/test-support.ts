/**
 * Test helpers for the server: a configured `ServerApp` in a temporary data folder, and
 * fake sockets that record the frames they receive. Not imported by production code.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EventChannel } from '@shared/ipc-contract'
import type { ServerFrame } from '@shared/server-protocol'
import type { CurrentUser } from '@shared/types/auth'
import type { ConnectionConfig } from '@shared/types/connection'
import type { IpcResult } from '@shared/types/ipc'
import { createServerApp, type ServerApp, type ServerAppOptions } from './app'
import type { ServerConfig } from './config'
import type { ClientSocket } from './ws/socket-hub'

export const TEST_PORT = 0

export function testConfig(dataDir: string, overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    port: TEST_PORT,
    publicUrl: 'http://localhost:8080',
    publicOrigin: 'http://localhost:8080',
    allowedOrigins: new Set(['http://localhost:8080']),
    dataDir,
    secretKey: randomBytes(32),
    auth: 'mock',
    mockUsers: [
      { sub: 'alice', name: 'Alice', email: 'alice@example.com' },
      { sub: 'bob', name: 'Bob' },
      { sub: 'carol', name: 'Carol' }
    ],
    admins: new Set(['alice']),
    adminGroups: new Set<string>(),
    cookieSecure: false,
    trustProxy: false,
    mcp: false,
    staticDir: join(dataDir, 'web'),
    ...overrides
  }
}

export interface TestApp {
  app: ServerApp
  dir: string
  cleanup(): Promise<void>
}

export async function createTestApp(
  overrides: Partial<ServerConfig> = {},
  options: ServerAppOptions = {}
): Promise<TestApp> {
  const dir = await mkdtemp(join(tmpdir(), 'mongrove-server-'))
  const app = await createServerApp(testConfig(dir, overrides), {
    sessionWriteDelayMs: 5,
    ...options
  })
  return {
    app,
    dir,
    async cleanup() {
      await app.close()
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  }
}

export const ALICE: CurrentUser = {
  sub: 'alice',
  name: 'Alice',
  email: 'alice@example.com',
  isAdmin: true
}
export const BOB: CurrentUser = { sub: 'bob', name: 'Bob', isAdmin: false }
export const CAROL: CurrentUser = { sub: 'carol', name: 'Carol', isAdmin: false }

/** A socket that records frames instead of sending them. */
export class FakeSocket implements ClientSocket {
  readonly frames: ServerFrame[] = []
  closed: { code: number; reason: string } | undefined
  windowId: number | undefined = undefined
  lastActiveAt: number | undefined = undefined
  readonly locale = 'en-US'

  constructor(
    readonly id: number,
    readonly sessionId: string,
    readonly user: CurrentUser
  ) {}

  send(frame: ServerFrame): void {
    this.frames.push(frame)
  }

  close(code: number, reason: string): void {
    this.closed = { code, reason }
  }

  events(channel: EventChannel): unknown[] {
    return this.frames.flatMap((frame) =>
      frame.type === 'event' && frame.channel === channel ? [frame.payload] : []
    )
  }
}

/** A signed-in user with a session and an attached fake socket. */
export interface TestClient {
  user: CurrentUser
  sessionId: string
  socket: FakeSocket
  invoke(channel: string, request?: unknown): Promise<IpcResult<unknown>>
  /** Like invoke, but returns the value or throws the error code. */
  call<T = unknown>(channel: string, request?: unknown): Promise<T>
}

/**
 * Signs `user` in as the HTTP sign-in does: records the sign-in (with `user.groups` as the
 * `groups` claim), builds the user from the access store, creates a session and attaches a
 * fake socket that shares the session's user (as real sockets do).
 */
export async function signIn(app: ServerApp, user: CurrentUser): Promise<TestClient> {
  await app.access.recordSignIn(user)
  const session = await app.sessions.create(app.userFor(user), user.groups ?? [])
  const socket = new FakeSocket(app.hub.nextId(), session.id, session.user)
  app.hub.add(socket)
  const data = await app.users.get(user.sub)
  socket.windowId = data.attach(null)
  const invoke = (channel: string, request?: unknown): Promise<IpcResult<unknown>> =>
    app.registrar.invoke(channel, request, {
      user: session.user,
      sessionId: session.id,
      socketId: socket.id
    })
  return {
    user: session.user,
    sessionId: session.id,
    socket,
    invoke,
    async call<T>(channel: string, request?: unknown): Promise<T> {
      const result = await invoke(channel, request)
      if (!result.ok) throw new Error(result.error.code)
      return result.value as T
    }
  }
}

export function connectionConfig(
  id: string,
  port: number,
  overrides: Partial<ConnectionConfig> = {}
): ConnectionConfig {
  return {
    id,
    name: `Connection ${id}`,
    kind: 'direct',
    hosts: [{ host: '127.0.0.1', port }],
    auth: { mechanism: 'none' },
    tls: { enabled: false, allowInvalidCertificates: false, allowInvalidHostnames: false },
    ssh: { enabled: false, host: '', port: 22, username: '', auth: 'password' },
    readPreference: 'primary',
    appearance: {
      environment: 'none',
      color: null,
      workspaceColor: { style: 'none', strength: 12 },
      warningBar: { enabled: false, title: '', message: '' },
      warningBarColor: 'environment',
      readOnlyByDefault: false,
      typedConfirmation: false
    },
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

/** Waits until `check` passes (polling), for asynchronous events. */
export async function eventually(check: () => void, timeoutMs = 5000): Promise<void> {
  const started = Date.now()
  for (;;) {
    try {
      check()
      return
    } catch (error) {
      if (Date.now() - started > timeoutMs) throw error
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
}
