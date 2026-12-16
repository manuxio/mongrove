import { spawn } from 'node:child_process'
import { createConnection, type Socket } from 'node:net'

/**
 * The stdio launcher for MCP clients (features/mcp-server.md): Mongrove's own executable run
 * as plain Node (`ELECTRON_RUN_AS_NODE=1`, because an Electron app has no usable stdin on
 * Windows) with this script, the local socket of the running Mongrove and the arguments that
 * start Mongrove:
 *
 *   Mongrove mcp-bridge.js <socket> [launch arguments...]
 *
 * It bridges stdin / stdout to the socket (one MCP session per launcher). If Mongrove is not
 * running it is started minimised and the launcher waits up to 30 seconds for the MCP server.
 * The protocol itself (approval, pause, tools) is handled by the running app; nothing but MCP
 * messages is written to stdout. Only Node built-ins are used: no Electron, no shared chunks.
 */

const START_TIMEOUT_MS = 30_000
const RETRY_MS = 500
/** Added to the launch arguments: no splash, first window minimised (see main/index.ts). */
const BACKGROUND_FLAG = '--mcp-background'

function tryConnect(path: string): Promise<Socket | null> {
  return new Promise((resolve) => {
    const socket = createConnection(path)
    socket.once('connect', () => {
      socket.removeAllListeners('error')
      resolve(socket)
    })
    socket.once('error', () => {
      socket.destroy()
      resolve(null)
    })
  })
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Starts Mongrove itself (same executable, without the Node mode), detached. */
function startMongrove(launchArgs: string[]): void {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(process.execPath, [...launchArgs, BACKGROUND_FLAG], {
    detached: true,
    stdio: 'ignore',
    env
  })
  child.on('error', () => undefined)
  child.unref()
}

async function main(): Promise<void> {
  const [path, ...launchArgs] = process.argv.slice(2)
  if (!path) {
    process.stderr.write('Usage: mcp-bridge <socket> [launch arguments...]\n')
    process.exit(2)
  }
  let socket = await tryConnect(path)
  if (!socket) {
    startMongrove(launchArgs)
    const deadline = Date.now() + START_TIMEOUT_MS
    while (!socket && Date.now() < deadline) {
      await delay(RETRY_MS)
      socket = await tryConnect(path)
    }
  }
  if (!socket) {
    process.stderr.write(
      'Mongrove MCP server is not reachable: start Mongrove and turn on Settings > MCP server.\n'
    )
    process.exit(1)
  }
  const connected = socket
  process.stdin.pipe(connected)
  connected.pipe(process.stdout)
  process.stdin.on('end', () => connected.end())
  connected.on('close', () => process.exit(0))
  connected.on('error', () => process.exit(1))
}

void main()
