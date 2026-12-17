import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { chmod, mkdir, rm } from 'node:fs/promises'
import { createConnection, createServer, type Server, type Socket } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { McpDesktopHub } from './session-hub'

/** Longest Unix socket path that works everywhere (macOS allows 104 bytes). */
const MAX_SOCKET_PATH = 100
export const MAX_PIPE_CLIENTS = 32

/**
 * The secret the stdio launcher sends first, in the user data folder (mode 0600). Its path
 * reaches the launcher through this environment variable of the client configuration.
 */
export const BRIDGE_KEY_FILE = 'mcp-bridge.key'
export const BRIDGE_KEY_ENV = 'MONGROVE_MCP_KEY_FILE'
/** First line the launcher sends: this prefix and the secret (hex), then a newline. */
export const BRIDGE_AUTH_PREFIX = 'MONGROVE-MCP-AUTH '
/** The launcher must authenticate within this time, in this many bytes. */
export const BRIDGE_AUTH_TIMEOUT_MS = 5_000
const MAX_AUTH_LINE = 256
const SECRET_PATTERN = /^[0-9a-f]{64}$/

export function bridgeKeyPath(userDataDir: string): string {
  return join(userDataDir, BRIDGE_KEY_FILE)
}

/**
 * The launcher secret of a profile (32 random bytes, hex), created on first use with mode
 * 0600 so only the user can read it.
 */
export function loadBridgeSecret(userDataDir: string): string {
  const path = bridgeKeyPath(userDataDir)
  try {
    const existing = readFileSync(path, 'utf8').trim()
    if (SECRET_PATTERN.test(existing)) return existing
  } catch {
    // Missing: created below.
  }
  const secret = randomBytes(32).toString('hex')
  mkdirSync(userDataDir, { recursive: true })
  writeFileSync(path, `${secret}\n`, { encoding: 'utf8', mode: 0o600 })
  try {
    chmodSync(path, 0o600)
  } catch {
    // Windows: the file is in the user's profile, which other users cannot read.
  }
  return secret
}

/**
 * A folder only the user can use for the socket when the user data folder's path is too
 * long: `$XDG_RUNTIME_DIR` (Linux, per user), the per-user temporary folder on macOS, else a
 * folder in the home directory. Never a shared folder such as `/tmp`.
 */
function privateSocketDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string {
  const runtime = env['XDG_RUNTIME_DIR']
  if (runtime && runtime.startsWith('/')) return runtime
  if (platform === 'darwin') return tmpdir()
  return join(homedir(), '.mongrove-mcp')
}

/**
 * The local socket (named pipe on Windows) that the stdio launcher (main/mcp-bridge.ts)
 * forwards to. Each profile has its own. The Windows pipe name includes a hash of the
 * profile's secret, so other users cannot predict it (and cannot create it first); on
 * other systems the socket is in the user data folder (or a user-private folder) with mode
 * 0600. Either way the launcher must also send the secret first.
 */
export function mcpPipePath(
  userDataDir: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env
): string {
  const secret = loadBridgeSecret(userDataDir)
  const hash = createHash('sha256')
    .update(`${userDataDir.toLowerCase()}\u0000${secret}`)
    .digest('hex')
    .slice(0, 32)
  if (platform === 'win32') return `\\\\.\\pipe\\mongrove-mcp-${hash}`
  const inData = join(userDataDir, 'mcp.sock')
  if (inData.length <= MAX_SOCKET_PATH) return inData
  return join(privateSocketDir(platform, env), `mongrove-mcp-${hash.slice(0, 16)}.sock`)
}

function secretsMatch(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

function isWindowsPipe(path: string): boolean {
  return path.startsWith('\\\\.\\pipe\\')
}

/** True when something answers on `path` (another Mongrove holds the socket). */
function inUse(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection(path)
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

/**
 * Serves MCP over the local socket: each connection first sends the launcher secret
 * (`BRIDGE_AUTH_PREFIX` + secret + newline, within 5 seconds), then is one stdio-style
 * session (newline delimited JSON-RPC), started on the hub like an HTTP session. A wrong or
 * missing secret closes the connection. New clients still need the user's approval.
 */
export class McpPipeServer {
  private server: Server | null = null
  private readonly sockets = new Set<Socket>()

  constructor(
    private readonly hub: Pick<McpDesktopHub, 'connect'>,
    private readonly secret: () => string
  ) {}

  get listening(): boolean {
    return this.server !== null
  }

  async listen(path: string): Promise<void> {
    if (this.server) await this.close()
    if (!isWindowsPipe(path)) await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    const server = createServer((socket) => this.accept(socket))
    server.maxConnections = MAX_PIPE_CLIENTS
    const attempt = (): Promise<void> =>
      new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(path, () => {
          server.off('error', reject)
          resolve()
        })
      })
    try {
      await attempt()
    } catch (error) {
      // A stale Unix socket left by a crash: remove it if nobody answers, then retry.
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'EADDRINUSE' || isWindowsPipe(path) || (await inUse(path))) throw error
      await rm(path, { force: true })
      await attempt()
    }
    if (!isWindowsPipe(path)) await chmod(path, 0o600).catch(() => undefined)
    this.server = server
  }

  async close(): Promise<void> {
    const server = this.server
    this.server = null
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()))
  }

  private accept(socket: Socket): void {
    this.sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => this.sockets.delete(socket))
    let received = Buffer.alloc(0)
    const timer = setTimeout(() => socket.destroy(), BRIDGE_AUTH_TIMEOUT_MS)
    socket.once('close', () => clearTimeout(timer))
    const onData = (chunk: Buffer): void => {
      received = Buffer.concat([received, chunk])
      const end = received.indexOf(0x0a)
      if (end === -1) {
        if (received.length > MAX_AUTH_LINE) socket.destroy()
        return
      }
      socket.off('data', onData)
      clearTimeout(timer)
      const line = received.subarray(0, end).toString('utf8').replace(/\r$/, '')
      const rest = received.subarray(end + 1)
      const given = line.startsWith(BRIDGE_AUTH_PREFIX) ? line.slice(BRIDGE_AUTH_PREFIX.length) : ''
      if (!secretsMatch(given, this.secret())) {
        socket.destroy()
        return
      }
      // Whatever followed the secret is the start of the MCP stream.
      socket.pause()
      if (rest.length > 0) socket.unshift(rest)
      this.serve(socket)
    }
    socket.on('data', onData)
  }

  private serve(socket: Socket): void {
    const transport = new StdioServerTransport(socket, socket)
    const end = (): void => {
      this.sockets.delete(socket)
      void transport.close().catch(() => undefined)
    }
    socket.on('close', end)
    this.hub
      .connect(transport, 'stdio', () => socket.end())
      .then(() => socket.resume())
      .catch(() => socket.destroy())
  }
}
