import { connect } from 'node:net'
import { MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  SSH_ERROR_CODES,
  SshTunnelError,
  describeHostKey,
  isLoopbackAddress,
  mapSshError,
  openSshTunnel,
  type SshTunnel
} from './ssh-tunnel'
import { closedPort, startTestSshServer, type TestSshServer } from './test-ssh-server'

let mongo: MongoMemoryServer
let ssh: TestSshServer
let mongoPort: number

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
  mongoPort = Number(new URL(mongo.getUri()).port)
  ssh = await startTestSshServer()
}, 120_000)

afterAll(async () => {
  await ssh?.close()
  await mongo?.stop()
})

async function expectCode(promise: Promise<unknown>, code: string): Promise<SshTunnelError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(SshTunnelError)
  expect((error as SshTunnelError).code).toBe(code)
  return error as SshTunnelError
}

async function pingThrough(tunnel: SshTunnel): Promise<void> {
  const client = new MongoClient(`mongodb://${tunnel.localHost}:${tunnel.localPort}/`, {
    directConnection: true,
    serverSelectionTimeoutMS: 5000
  })
  try {
    await client.connect()
    expect(await client.db('admin').command({ ping: 1 })).toMatchObject({ ok: 1 })
  } finally {
    await client.close()
  }
}

describe('openSshTunnel', () => {
  it('forwards a MongoClient through the tunnel with password auth', async () => {
    const tunnel = await openSshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'password',
      password: ssh.password,
      target: { host: '127.0.0.1', port: mongoPort }
    })
    try {
      expect(tunnel.localHost).toBe('127.0.0.1')
      expect(tunnel.localPort).toBeGreaterThan(0)
      const before = ssh.forwards()
      await pingThrough(tunnel)
      expect(ssh.forwards()).toBeGreaterThan(before)
    } finally {
      await tunnel.close()
    }
    // The local port is closed afterwards.
    await expect(
      new Promise((resolve, reject) => {
        const s = connect(tunnel.localPort, '127.0.0.1')
        s.once('connect', () => {
          s.destroy()
          resolve('connected')
        })
        s.once('error', reject)
      })
    ).rejects.toThrow()
  })

  it('authenticates with an encrypted private key file', async () => {
    const tunnel = await openSshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'privateKey',
      privateKeyFile: '/keys/id',
      passphrase: ssh.keyPassphrase,
      target: { host: '127.0.0.1', port: mongoPort },
      readKey: (path) =>
        path === '/keys/id'
          ? Promise.resolve(Buffer.from(ssh.privateKey))
          : Promise.reject(new Error())
    })
    try {
      await pingThrough(tunnel)
    } finally {
      await tunnel.close()
    }
  })

  it('maps a wrong password to authFailed without leaking it', async () => {
    const error = await expectCode(
      openSshTunnel({
        host: '127.0.0.1',
        port: ssh.port,
        username: ssh.username,
        auth: 'password',
        password: 'wrong-secret',
        target: { host: '127.0.0.1', port: mongoPort }
      }),
      SSH_ERROR_CODES.authFailed
    )
    expect(error.message).not.toContain('wrong-secret')
  })

  it('checks the host key before authenticating', async () => {
    const seen: unknown[] = []
    const accepted = await openSshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'password',
      password: ssh.password,
      target: { host: '127.0.0.1', port: mongoPort },
      verifyHostKey: (key) => {
        seen.push(key)
        return null
      }
    })
    await accepted.close()
    expect(seen).toEqual([ssh.hostKey])

    const refusal = new SshTunnelError(SSH_ERROR_CODES.hostKeyUnknown, 'not trusted', {
      host: '127.0.0.1',
      port: ssh.port,
      ...ssh.hostKey
    })
    const before = ssh.authAttempts()
    const error = await expectCode(
      openSshTunnel({
        host: '127.0.0.1',
        port: ssh.port,
        username: ssh.username,
        auth: 'password',
        password: ssh.password,
        target: { host: '127.0.0.1', port: mongoPort },
        verifyHostKey: () => refusal
      }),
      SSH_ERROR_CODES.hostKeyUnknown
    )
    expect(error).toBe(refusal)
    // No credential was offered to the refused host.
    expect(ssh.authAttempts()).toBe(before)
  })

  it('maps a closed port to unreachable', async () => {
    await expectCode(
      openSshTunnel({
        host: '127.0.0.1',
        port: await closedPort(),
        username: 'u',
        auth: 'password',
        password: 'p',
        target: { host: '127.0.0.1', port: mongoPort }
      }),
      SSH_ERROR_CODES.unreachable
    )
  })

  it('maps key problems', async () => {
    const base = {
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'privateKey' as const,
      privateKeyFile: '/keys/id',
      target: { host: '127.0.0.1', port: mongoPort }
    }
    await expectCode(
      openSshTunnel({
        ...base,
        readKey: () => Promise.reject(Object.assign(new Error('x'), { code: 'ENOENT' }))
      }),
      SSH_ERROR_CODES.keyUnreadable
    )
    await expectCode(
      openSshTunnel({ ...base, readKey: () => Promise.resolve(Buffer.from('not a key')) }),
      SSH_ERROR_CODES.keyUnreadable
    )
    const wrong = await expectCode(
      openSshTunnel({
        ...base,
        passphrase: 'bad-passphrase',
        readKey: () => Promise.resolve(Buffer.from(ssh.privateKey))
      }),
      SSH_ERROR_CODES.badPassphrase
    )
    expect(wrong.message).not.toContain('bad-passphrase')
    await expectCode(
      openSshTunnel({ ...base, readKey: () => Promise.resolve(Buffer.from(ssh.privateKey)) }),
      SSH_ERROR_CODES.badPassphrase
    )
  })

  it('records a forward failure when the target is unreachable from the SSH host', async () => {
    const tunnel = await openSshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'password',
      password: ssh.password,
      target: { host: '127.0.0.1', port: await closedPort() }
    })
    try {
      await new Promise<void>((resolve) => {
        const s = connect(tunnel.localPort, '127.0.0.1')
        s.on('error', () => undefined)
        s.on('close', () => resolve())
      })
      expect(tunnel.lastForwardError?.code).toBe(SSH_ERROR_CODES.forwardFailed)
    } finally {
      await tunnel.close()
    }
  })

  it('bounds the number of forwarded sockets', async () => {
    const tunnel = await openSshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'password',
      password: ssh.password,
      target: { host: '127.0.0.1', port: mongoPort },
      maxSockets: 1
    })
    const first = connect(tunnel.localPort, '127.0.0.1')
    first.on('error', () => undefined)
    try {
      await new Promise<void>((resolve) => first.once('connect', () => resolve()))
      // Give the server time to count the first socket.
      await new Promise((resolve) => setTimeout(resolve, 50))
      const second = connect(tunnel.localPort, '127.0.0.1')
      second.on('error', () => undefined)
      await new Promise<void>((resolve) => second.once('close', () => resolve()))
      expect(first.destroyed).toBe(false)
    } finally {
      first.destroy()
      await tunnel.close()
    }
  })

  it('reports an unexpected close of the SSH connection', async () => {
    const tunnel = await openSshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: ssh.username,
      auth: 'password',
      password: ssh.password,
      target: { host: '127.0.0.1', port: mongoPort }
    })
    const closed = new Promise<SshTunnelError>((resolve) => tunnel.onClose(resolve))
    ssh.dropClients()
    expect((await closed).code).toBe(SSH_ERROR_CODES.closed)
    await tunnel.close()
  })
})

describe('describeHostKey', () => {
  it('reads the key type and the OpenSSH SHA-256 fingerprint', () => {
    const type = Buffer.from('ssh-ed25519')
    const blob = Buffer.concat([Buffer.from([0, 0, 0, type.length]), type, Buffer.alloc(36, 7)])
    const { keyType, fingerprint } = describeHostKey(blob)
    expect(keyType).toBe('ssh-ed25519')
    expect(fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(describeHostKey(Buffer.from([1, 2])).keyType).toBe('unknown')
  })
})

describe('isLoopbackAddress', () => {
  it('accepts only loopback peers', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::1')).toBe(true)
    expect(isLoopbackAddress('10.0.0.5')).toBe(false)
    expect(isLoopbackAddress('::ffff:192.168.1.2')).toBe(false)
    expect(isLoopbackAddress(undefined)).toBe(false)
  })
})

describe('mapSshError', () => {
  it('maps levels and network codes', () => {
    expect(mapSshError(Object.assign(new Error('x'), { level: 'client-timeout' })).code).toBe(
      SSH_ERROR_CODES.timeout
    )
    expect(mapSshError(Object.assign(new Error('x'), { code: 'ENOTFOUND' })).code).toBe(
      SSH_ERROR_CODES.unreachable
    )
    expect(mapSshError(new Error('something else')).code).toBe(SSH_ERROR_CODES.unknown)
  })
})
