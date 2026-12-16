import { createHash } from 'node:crypto'
import { chmod, rm } from 'node:fs/promises'
import { createConnection, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { McpDesktopHub } from './session-hub'

/** Longest Unix socket path that works everywhere (macOS allows 104 bytes). */
const MAX_SOCKET_PATH = 100
export const MAX_PIPE_CLIENTS = 32

/**
 * The local socket (named pipe on Windows) that the stdio launcher (main/mcp-bridge.ts) forwards to. It is
 * derived from the user data directory, so each profile has its own, and only the user's
 * processes can open it (Unix socket mode 0600; Windows pipes deny write access to others).
 */
export function mcpPipePath(
  userDataDir: string,
  platform: NodeJS.Platform = process.platform
): string {
  const hash = createHash('sha256').update(userDataDir.toLowerCase()).digest('hex').slice(0, 16)
  if (platform === 'win32') return `\\\\.\\pipe\\mongrove-mcp-${hash}`
  const inData = join(userDataDir, 'mcp.sock')
  return inData.length <= MAX_SOCKET_PATH ? inData : join(tmpdir(), `mongrove-mcp-${hash}.sock`)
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
 * Serves MCP over the local socket: each connection is one stdio-style session (newline
 * delimited JSON-RPC), started on the hub like an HTTP session but without a token (the OS
 * restricts who can open the socket). New clients still need the user's approval.
 */
export class McpPipeServer {
  private server: Server | null = null
  private readonly sockets = new Set<Socket>()

  constructor(private readonly hub: Pick<McpDesktopHub, 'connect'>) {}

  get listening(): boolean {
    return this.server !== null
  }

  async listen(path: string): Promise<void> {
    if (this.server) await this.close()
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
    const transport = new StdioServerTransport(socket, socket)
    const end = (): void => {
      this.sockets.delete(socket)
      void transport.close().catch(() => undefined)
    }
    socket.on('error', () => socket.destroy())
    socket.on('close', end)
    this.hub.connect(transport, 'stdio', () => socket.end()).catch(() => socket.destroy())
  }
}
