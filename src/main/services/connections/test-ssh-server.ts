/**
 * In-process SSH server for tests: password and public-key authentication, and `direct-tcpip`
 * forwarding. Imported only by test files.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { connect, type AddressInfo } from 'node:net'
import { Server, utils, type Connection, type ParsedKey } from 'ssh2'

export interface TestSshServer {
  port: number
  username: string
  password: string
  /** OpenSSH private key (encrypted with `keyPassphrase`) accepted for `username`. */
  privateKey: string
  keyPassphrase: string
  /** The server's host key, as `describeHostKey` reports it. */
  hostKey: { keyType: string; fingerprint: string }
  /** Number of forwarded channels opened so far. */
  forwards(): number
  /** Number of authentication attempts received so far. */
  authAttempts(): number
  /** Drops every client connection (simulates a lost SSH link). */
  dropClients(): void
  close(): Promise<void>
}

function equal(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function startTestSshServer(): Promise<TestSshServer> {
  const username = 'tunnel'
  const password = 'tunnel-pw'
  const keyPassphrase = 'key-pass'
  const hostKey = utils.generateKeyPairSync('ed25519')
  const parsedHost = utils.parseKey(hostKey.private)
  if (parsedHost instanceof Error) throw parsedHost
  const hostPublic = (Array.isArray(parsedHost) ? parsedHost[0] : parsedHost) as ParsedKey
  const hostBlob = hostPublic.getPublicSSH()
  const hostFingerprint = `SHA256:${createHash('sha256').update(hostBlob).digest('base64').replace(/=+$/, '')}`
  // ssh2 occasionally emits a public key its own parser rejects ("Malformed OpenSSH public
  // key"); a fresh pair parses, so try a few before failing the test run.
  let clientKey = utils.generateKeyPairSync('ed25519', {
    passphrase: keyPassphrase,
    cipher: 'aes256-cbc',
    rounds: 16
  })
  let parsed = utils.parseKey(clientKey.public)
  for (let attempt = 1; parsed instanceof Error && attempt < 5; attempt++) {
    clientKey = utils.generateKeyPairSync('ed25519', {
      passphrase: keyPassphrase,
      cipher: 'aes256-cbc',
      rounds: 16
    })
    parsed = utils.parseKey(clientKey.public)
  }
  if (parsed instanceof Error) throw parsed
  const allowedKey = (Array.isArray(parsed) ? parsed[0] : parsed) as ParsedKey
  const allowedPublic = allowedKey.getPublicSSH()

  const clients = new Set<Connection>()
  let forwardCount = 0
  let authCount = 0

  const server = new Server({ hostKeys: [hostKey.private] }, (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      authCount++
      if (ctx.username !== username) return ctx.reject(['password', 'publickey'])
      if (ctx.method === 'password' && ctx.password === password) return ctx.accept()
      if (
        ctx.method === 'publickey' &&
        ctx.key.algo === allowedKey.type &&
        equal(ctx.key.data, allowedPublic)
      ) {
        if (!ctx.signature || !ctx.blob) return ctx.accept()
        if (allowedKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo) === true) return ctx.accept()
      }
      ctx.reject(['password', 'publickey'])
    })
    client.on('ready', () => {
      client.on('tcpip', (accept, reject, info) => {
        const socket = connect(info.destPort, info.destIP)
        socket.once('error', () => reject?.())
        socket.once('connect', () => {
          forwardCount++
          const stream = accept()
          if (!stream) {
            socket.destroy()
            return
          }
          socket.removeAllListeners('error')
          socket.on('error', () => stream.destroy())
          stream.on('error', () => socket.destroy())
          stream.pipe(socket).pipe(stream)
        })
      })
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port

  return {
    port,
    username,
    password,
    privateKey: clientKey.private,
    keyPassphrase,
    hostKey: { keyType: hostPublic.type, fingerprint: hostFingerprint },
    forwards: () => forwardCount,
    authAttempts: () => authCount,
    dropClients() {
      for (const client of clients) client.end()
    },
    async close() {
      for (const client of clients) client.end()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
}

/** A TCP port on 127.0.0.1 with nothing listening. */
export async function closedPort(): Promise<number> {
  const { createServer } = await import('node:net')
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return port
}
