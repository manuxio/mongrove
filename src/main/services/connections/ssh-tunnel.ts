import { readFile } from 'node:fs/promises'
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { Client, type ConnectConfig } from 'ssh2'
import type { HostPort } from '@shared/types/connection'

export const SSH_ERROR_CODES = {
  authFailed: 'errors:ssh.authFailed',
  unreachable: 'errors:ssh.unreachable',
  keyUnreadable: 'errors:ssh.keyUnreadable',
  badPassphrase: 'errors:ssh.badPassphrase',
  timeout: 'errors:ssh.timeout',
  forwardFailed: 'errors:ssh.forwardFailed',
  closed: 'errors:ssh.closed',
  unknown: 'errors:ssh.unknown'
} as const

export type SshErrorCode = (typeof SSH_ERROR_CODES)[keyof typeof SSH_ERROR_CODES]

/** A tunnel failure. `message` never contains secrets. */
export class SshTunnelError extends Error {
  override readonly name = 'SshTunnelError'

  constructor(
    readonly code: SshErrorCode,
    message: string
  ) {
    super(message)
  }
}

export interface SshTunnelOptions {
  host: string
  port: number
  username: string
  auth: 'password' | 'privateKey'
  password?: string
  privateKeyFile?: string
  passphrase?: string
  /** Where the SSH server forwards to (as seen from the SSH server). */
  target: HostPort
  /** Timeout of the SSH handshake. Default 10 s. */
  readyTimeoutMs?: number
  /** Keepalive interval. Default 15 s. */
  keepaliveIntervalMs?: number
  /** Reads the private key file (injectable for tests). */
  readKey?: (path: string) => Promise<Buffer>
}

export interface SshTunnel {
  /** Always 127.0.0.1. */
  readonly localHost: string
  readonly localPort: number
  /** The last failure of a forwarded channel (target unreachable from the SSH host…). */
  readonly lastForwardError: SshTunnelError | undefined
  /** Registers a callback for an unexpected close (SSH connection lost). */
  onClose(listener: (error: SshTunnelError) => void): () => void
  close(): Promise<void>
}

const NETWORK_ERRORS = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'ECONNRESET'
])

/** Maps an ssh2 / socket error to a tunnel error with a safe message. */
export function mapSshError(error: unknown): SshTunnelError {
  if (error instanceof SshTunnelError) return error
  const e = (error ?? {}) as { level?: unknown; code?: unknown; message?: unknown }
  const message = typeof e.message === 'string' ? e.message : String(error)
  const code = typeof e.code === 'string' ? e.code : undefined
  if (e.level === 'client-authentication') {
    return new SshTunnelError(SSH_ERROR_CODES.authFailed, message)
  }
  if (e.level === 'client-timeout') return new SshTunnelError(SSH_ERROR_CODES.timeout, message)
  if (/cannot parse privatekey|private key/i.test(message)) {
    return new SshTunnelError(
      /passphrase/i.test(message) ? SSH_ERROR_CODES.badPassphrase : SSH_ERROR_CODES.keyUnreadable,
      message
    )
  }
  if (code !== undefined && NETWORK_ERRORS.has(code)) {
    return new SshTunnelError(SSH_ERROR_CODES.unreachable, message)
  }
  if (/timed out/i.test(message)) return new SshTunnelError(SSH_ERROR_CODES.timeout, message)
  return new SshTunnelError(SSH_ERROR_CODES.unknown, message)
}

async function connectConfig(options: SshTunnelOptions): Promise<ConnectConfig> {
  const config: ConnectConfig = {
    host: options.host,
    port: options.port,
    username: options.username,
    readyTimeout: options.readyTimeoutMs ?? 10_000,
    keepaliveInterval: options.keepaliveIntervalMs ?? 15_000,
    keepaliveCountMax: 3,
    // Never fall back to interactive prompts or agents: only the configured method.
    tryKeyboard: false
  }
  if (options.auth === 'password') {
    config.password = options.password ?? ''
  } else {
    if (!options.privateKeyFile) {
      throw new SshTunnelError(SSH_ERROR_CODES.keyUnreadable, 'No private key file')
    }
    try {
      config.privateKey = await (options.readKey ?? ((p: string) => readFile(p)))(
        options.privateKeyFile
      )
    } catch (error) {
      const code = (error as { code?: unknown }).code
      throw new SshTunnelError(
        SSH_ERROR_CODES.keyUnreadable,
        `Cannot read the private key file${typeof code === 'string' ? ` (${code})` : ''}`
      )
    }
    if (options.passphrase !== undefined) config.passphrase = options.passphrase
  }
  return config
}

/**
 * Opens an SSH connection and a local TCP server on 127.0.0.1 (ephemeral port) that forwards
 * every accepted socket to `target` through the SSH server (`direct-tcpip`).
 */
export async function openSshTunnel(options: SshTunnelOptions): Promise<SshTunnel> {
  const config = await connectConfig(options)
  const client = new Client()

  await new Promise<void>((resolve, reject) => {
    const onError = (error: unknown): void => {
      client.removeListener('ready', onReady)
      client.end()
      reject(mapSshError(error))
    }
    const onReady = (): void => {
      client.removeListener('error', onError)
      resolve()
    }
    client.once('ready', onReady)
    client.once('error', onError)
    try {
      client.connect(config)
    } catch (error) {
      // ssh2 throws synchronously for unparseable keys or bad passphrases.
      client.removeListener('ready', onReady)
      client.removeListener('error', onError)
      reject(mapSshError(error))
    }
  })

  const sockets = new Set<Socket>()
  const closeListeners = new Set<(error: SshTunnelError) => void>()
  let lastForwardError: SshTunnelError | undefined
  let closing = false

  const server: Server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.pause()
    client.forwardOut(
      '127.0.0.1',
      socket.remotePort ?? 0,
      options.target.host,
      options.target.port,
      (error, stream) => {
        if (error) {
          lastForwardError = new SshTunnelError(SSH_ERROR_CODES.forwardFailed, error.message)
          socket.destroy()
          return
        }
        stream.on('error', () => socket.destroy())
        stream.on('close', () => socket.destroy())
        socket.on('close', () => stream.destroy())
        socket.pipe(stream).pipe(socket)
        socket.resume()
      }
    )
  })

  const shutdown = async (): Promise<void> => {
    for (const socket of sockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    client.end()
  }

  // Errors after "ready" (keepalive timeout, connection reset) end the tunnel.
  client.on('error', () => undefined)
  client.on('close', () => {
    if (closing) return
    closing = true
    void shutdown()
    const error = new SshTunnelError(SSH_ERROR_CODES.closed, 'SSH connection closed')
    for (const listener of [...closeListeners]) listener(error)
  })

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
  } catch (error) {
    closing = true
    client.end()
    throw mapSshError(error)
  }

  const address = server.address() as AddressInfo

  return {
    localHost: '127.0.0.1',
    localPort: address.port,
    get lastForwardError() {
      return lastForwardError
    },
    onClose(listener) {
      closeListeners.add(listener)
      return () => {
        closeListeners.delete(listener)
      }
    },
    async close() {
      if (closing) return
      closing = true
      await shutdown()
    }
  }
}
