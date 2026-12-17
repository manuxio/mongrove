import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createConnection, type Socket } from 'node:net'

/**
 * The stdio launcher for MCP clients (features/mcp-server.md): Mongrove's own executable run
 * as plain Node (`ELECTRON_RUN_AS_NODE=1`, because an Electron app has no usable stdin on
 * Windows) with this script, the local socket of the running Mongrove and the arguments that
 * start Mongrove:
 *
 *   Mongrove mcp-bridge.js <socket> [launch arguments...]
 *
 * It first sends the secret of the file named by `MONGROVE_MCP_KEY_FILE` (written by Mongrove
 * in its user data folder, readable only by the user), then bridges stdin / stdout to the
 * socket (one MCP session per launcher). If Mongrove is not
 * running it is started minimised and the launcher waits up to 30 seconds for the MCP server.
 * The protocol itself (approval, pause, tools) is handled by the running app; nothing but MCP
 * messages is written to stdout. Only Node built-ins are used: no Electron, no shared chunks.
 */

const START_TIMEOUT_MS = 30_000
const RETRY_MS = 500
/** Added to the launch arguments: no splash, first window minimised (see main/index.ts). */
const BACKGROUND_FLAG = '--mcp-background'
/**
 * Same values as `BRIDGE_KEY_ENV` and `BRIDGE_AUTH_PREFIX` in
 * services/mcp/desktop/pipe-server.ts (this script is bundled alone, without shared chunks).
 */
const KEY_ENV = 'MONGROVE_MCP_KEY_FILE'
const AUTH_PREFIX = 'MONGROVE-MCP-AUTH '

/** The launcher secret, or null when the file is missing or unreadable. */
function readSecret(path: string | undefined): string | null {
  if (!path) return null
  try {
    const secret = readFileSync(path, 'utf8').trim()
    return /^[0-9a-f]{64}$/.test(secret) ? secret : null
  } catch {
    return null
  }
}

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
  const keyFile = process.env[KEY_ENV]
  if (!keyFile) {
    process.stderr.write(
      `${KEY_ENV} is not set: copy the client configuration again from Mongrove's ` +
        'Settings > MCP server.\n'
    )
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
  // Mongrove creates the file on its first start: read it once the socket answers.
  const secret = readSecret(keyFile)
  if (!secret) {
    process.stderr.write(
      'Cannot read the Mongrove MCP key file: copy the client configuration again from ' +
        "Mongrove's Settings > MCP server.\n"
    )
    process.exit(1)
  }
  const connected = socket
  connected.write(`${AUTH_PREFIX}${secret}\n`)
  process.stdin.pipe(connected)
  connected.pipe(process.stdout)
  process.stdin.on('end', () => connected.end())
  connected.on('close', () => process.exit(0))
  connected.on('error', () => process.exit(1))
}

void main()
