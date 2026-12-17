import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MongoClient, type MongoClientOptions } from 'mongodb'
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server'
import { newConnectionConfig } from '@shared/connections/defaults'
import type {
  ConnectionConfig,
  ConnectionSecrets,
  ConnectionStatus,
  HostPort
} from '@shared/types/connection'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUERY_ERROR_CODES } from '@shared/query/error-codes'
import { IpcRequestError } from '../../ipc/errors'
import { toQueryError } from '../query/mongo-errors'
import { CONNECTION_ERROR_CODES, mapConnectionError, scrubMessage } from './connection-errors'
import { ConnectionManager, mergeSecrets } from './connection-manager'
import { ConnectionStore } from './connection-store'
import { KNOWN_HOSTS_FILE, KnownHostsStore } from './known-hosts-store'
import { SSH_ERROR_CODES, openSshTunnel, type SshTunnel, type SshTunnelOptions } from './ssh-tunnel'
import { closedPort, startTestSshServer, type TestSshServer } from './test-ssh-server'

const ROOT_USER = 'root'
const ROOT_PASSWORD = 'root-Secret-123'

let standalone: MongoMemoryServer
let replSet: MongoMemoryReplSet
let authServer: MongoMemoryServer
let ssh: TestSshServer

function hostOf(uri: string): HostPort {
  const first = uri.replace(/^mongodb:\/\//, '').split(/[/?,]/)[0] ?? ''
  const [host, port] = first.split(':')
  return { host: host ?? '', port: Number(port) }
}

beforeAll(async () => {
  ;[standalone, replSet, authServer, ssh] = await Promise.all([
    MongoMemoryServer.create(),
    MongoMemoryReplSet.create({ replSet: { count: 1, name: 'rs-test' } }),
    MongoMemoryServer.create({
      auth: { enable: true, customRootName: ROOT_USER, customRootPwd: ROOT_PASSWORD }
    }),
    startTestSshServer()
  ])
}, 180_000)

afterAll(async () => {
  await Promise.all([standalone?.stop(), replSet?.stop(), authServer?.stop(), ssh?.close()])
})

/** Secrets served to the manager, by connection id. */
class FakeSecrets {
  readonly data = new Map<string, ConnectionSecrets>()
  get(id: string): ConnectionSecrets {
    return { ...this.data.get(id) }
  }
}

let dir: string
let store: ConnectionStore
let secrets: FakeSecrets
let knownHosts: KnownHostsStore
let manager: ConnectionManager
let events: ConnectionStatus[]
let clients: MongoClient[]
let tunnels: SshTunnel[]

function config(patch: Partial<ConnectionConfig>): ConnectionConfig {
  return { ...newConnectionConfig('c1', new Date(0)), name: 'Test', ...patch }
}

function direct(
  id: string,
  host: HostPort,
  patch: Partial<ConnectionConfig> = {}
): ConnectionConfig {
  return config({ id, hosts: [host], ...patch })
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-manager-'))
  store = new ConnectionStore(dir)
  await store.load()
  secrets = new FakeSecrets()
  clients = []
  tunnels = []
  // The test SSH server's key is already trusted (host key checks have their own tests).
  await writeFile(
    join(dir, KNOWN_HOSTS_FILE),
    JSON.stringify({
      version: 1,
      hosts: [{ host: '127.0.0.1', port: ssh.port, ...ssh.hostKey, addedAt: '2026-01-01' }]
    })
  )
  knownHosts = new KnownHostsStore(dir)
  await knownHosts.load()
  manager = new ConnectionManager({
    store,
    secrets,
    knownHosts,
    now: () => new Date('2026-05-05T05:05:05.000Z'),
    createClient: (uri: string, options: MongoClientOptions) => {
      const client = new MongoClient(uri, { ...options, serverSelectionTimeoutMS: 2000 })
      clients.push(client)
      return client
    },
    openTunnel: async (options: SshTunnelOptions) => {
      const tunnel = await openSshTunnel(options)
      tunnels.push(tunnel)
      return tunnel
    }
  })
  events = []
  manager.onStatus((status) => events.push(status))
})

afterEach(async () => {
  await manager.closeAll()
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function allPayloads(): string {
  return JSON.stringify([events, manager.statuses()])
}

describe('ConnectionManager.connect', () => {
  it('connects to a standalone server and fills server information', async () => {
    await store.save(direct('s1', hostOf(standalone.getUri())))
    const status = await manager.connect('s1')
    expect(status).toMatchObject({ connectionId: 's1', state: 'connected', topology: 'standalone' })
    expect(status.serverVersion).toMatch(/^\d+\.\d+/)
    expect(events.map((e) => e.state)).toEqual(['connecting', 'connected'])
    expect(manager.statuses()).toEqual([status])

    const client = manager.getClient('s1')
    expect(await client.db('admin').command({ ping: 1 })).toMatchObject({ ok: 1 })
    expect(manager.getConfig('s1').id).toBe('s1')
    await vi.waitFor(() =>
      expect(store.get('s1')?.lastConnectedAt).toBe('2026-05-05T05:05:05.000Z')
    )

    // Already connected: same status, no new client.
    expect(await manager.connect('s1')).toEqual(status)
    expect(clients).toHaveLength(1)
  })

  it('returns the same promise while connecting', async () => {
    await store.save(direct('s1', hostOf(standalone.getUri())))
    const a = manager.connect('s1')
    const b = manager.connect('s1')
    expect(b).toBe(a)
    await a
    expect(clients).toHaveLength(1)
  })

  it('connects to a replica set and reports its name', async () => {
    const seed = hostOf(replSet.getUri())
    await store.save(
      config({ id: 'rs', kind: 'replicaSet', replicaSetName: 'rs-test', hosts: [seed] })
    )
    const status = await manager.connect('rs')
    expect(status).toMatchObject({
      state: 'connected',
      topology: 'replicaSet',
      replicaSetName: 'rs-test'
    })
  })

  it('connects with authentication', async () => {
    await store.save(
      direct('a1', hostOf(authServer.getUri()), {
        auth: { mechanism: 'SCRAM-SHA-256', username: ROOT_USER }
      })
    )
    secrets.data.set('a1', { password: ROOT_PASSWORD })
    const status = await manager.connect('a1')
    expect(status.state).toBe('connected')
    await manager.getClient('a1').db('admin').command({ listDatabases: 1 })
    expect(allPayloads()).not.toContain(ROOT_PASSWORD)
  })

  it('reports authFailed without leaking the password', async () => {
    await store.save(
      direct('a2', hostOf(authServer.getUri()), {
        auth: { mechanism: 'DEFAULT', username: ROOT_USER }
      })
    )
    secrets.data.set('a2', { password: 'Wrong-Password-42' })
    const status = await manager.connect('a2')
    expect(status.state).toBe('error')
    expect(status.error?.code).toBe(CONNECTION_ERROR_CODES.authFailed)
    expect(allPayloads()).not.toContain('Wrong-Password-42')
    expect(() => manager.getClient('a2')).toThrow(IpcRequestError)
  })

  it('reports a refused connection', async () => {
    await store.save(direct('r1', { host: '127.0.0.1', port: await closedPort() }))
    const status = await manager.connect('r1')
    expect(status.state).toBe('error')
    expect(status.error?.code).toBe(CONNECTION_ERROR_CODES.refused)
    expect(clients[0]).toBeDefined()
    expect(events.map((e) => e.state)).toEqual(['connecting', 'error'])
  })

  it('throws notFound for an unknown connection', () => {
    expect(() => manager.connect('nope')).toThrow(IpcRequestError)
    expect(() => manager.getConfig('nope')).toThrow(IpcRequestError)
  })

  it('connects through an SSH tunnel (replica set uses directConnection to the first seed)', async () => {
    const seed = hostOf(replSet.getUri())
    await store.save(
      config({
        id: 'tun',
        kind: 'replicaSet',
        replicaSetName: 'rs-test',
        hosts: [seed],
        ssh: {
          enabled: true,
          host: '127.0.0.1',
          port: ssh.port,
          username: ssh.username,
          auth: 'password'
        }
      })
    )
    secrets.data.set('tun', { sshPassword: ssh.password })
    const status = await manager.connect('tun')
    expect(status).toMatchObject({
      state: 'connected',
      topology: 'replicaSet',
      replicaSetName: 'rs-test'
    })
    expect(tunnels).toHaveLength(1)
    await manager.getClient('tun').db('admin').command({ ping: 1 })
    expect(allPayloads()).not.toContain(ssh.password)

    await manager.disconnect('tun')
    expect(events.at(-1)).toEqual({ connectionId: 'tun', state: 'disconnected' })
    // The tunnel lives exactly as long as the connection: its local port is closed.
    const { connect } = await import('node:net')
    const port = tunnels[0]!.localPort
    await expect(
      new Promise((resolve, reject) => {
        const s = connect(port, '127.0.0.1')
        s.once('connect', () => {
          s.destroy()
          resolve(true)
        })
        s.once('error', reject)
      })
    ).rejects.toThrow()
  })

  it('reports SSH auth failures', async () => {
    await store.save(
      direct('tun2', hostOf(standalone.getUri()), {
        ssh: {
          enabled: true,
          host: '127.0.0.1',
          port: ssh.port,
          username: ssh.username,
          auth: 'password'
        }
      })
    )
    secrets.data.set('tun2', { sshPassword: 'Nope-Not-It' })
    const status = await manager.connect('tun2')
    expect(status.error?.code).toBe(SSH_ERROR_CODES.authFailed)
    expect(allPayloads()).not.toContain('Nope-Not-It')
  })

  it('goes to error when the SSH connection is lost', async () => {
    await store.save(
      direct('tun3', hostOf(standalone.getUri()), {
        ssh: {
          enabled: true,
          host: '127.0.0.1',
          port: ssh.port,
          username: ssh.username,
          auth: 'password'
        }
      })
    )
    secrets.data.set('tun3', { sshPassword: ssh.password })
    expect((await manager.connect('tun3')).state).toBe('connected')
    ssh.dropClients()
    await vi.waitFor(() => expect(manager.status('tun3').state).toBe('error'))
    expect(manager.status('tun3').error?.code).toBe(SSH_ERROR_CODES.closed)
    expect(() => manager.getClient('tun3')).toThrow(IpcRequestError)
  })
})

describe('ConnectionManager.disconnect', () => {
  it('closes the client and emits disconnected', async () => {
    await store.save(direct('s1', hostOf(standalone.getUri())))
    await manager.connect('s1')
    await manager.disconnect('s1')
    expect(manager.statuses()).toEqual([])
    expect(manager.status('s1')).toEqual({ connectionId: 's1', state: 'disconnected' })
    expect(events.at(-1)).toEqual({ connectionId: 's1', state: 'disconnected' })
    expect(() => manager.getClient('s1')).toThrow(IpcRequestError)
    await manager.disconnect('s1') // no-op
  })

  it('cancels a connect in progress', async () => {
    await store.save(direct('s1', hostOf(standalone.getUri())))
    const pending = manager.connect('s1')
    await manager.disconnect('s1')
    expect((await pending).state).toBe('disconnected')
    expect(manager.statuses()).toEqual([])
    expect(() => manager.getClient('s1')).toThrow(IpcRequestError)
  })

  it('closeAll closes everything', async () => {
    await store.save(direct('s1', hostOf(standalone.getUri())))
    await store.save(direct('s2', hostOf(standalone.getUri())))
    await Promise.all([manager.connect('s1'), manager.connect('s2')])
    await manager.closeAll()
    expect(manager.statuses()).toEqual([])
  })
})

describe('connection lost (features/error-states.md)', () => {
  it('marks a connection lost while its server is down and clears it when it is back', async () => {
    const server = await MongoMemoryServer.create()
    const lossManager = new ConnectionManager({
      store,
      secrets,
      knownHosts,
      createClient: (uri: string, options: MongoClientOptions) =>
        new MongoClient(uri, {
          ...options,
          serverSelectionTimeoutMS: 1000,
          heartbeatFrequencyMS: 500
        })
    })
    const lossEvents: ConnectionStatus[] = []
    lossManager.onStatus((status) => lossEvents.push(status))
    try {
      await store.save(direct('lost1', hostOf(server.getUri())))
      expect((await lossManager.connect('lost1')).state).toBe('connected')
      expect(lossManager.status('lost1').lostSince).toBeUndefined()

      await server.stop({ doCleanup: false })
      await vi.waitFor(() => expect(lossManager.status('lost1').lostSince).toBeDefined(), {
        timeout: 15_000,
        interval: 100
      })
      // Still "connected": tabs are kept and the driver keeps trying.
      expect(lossManager.status('lost1').state).toBe('connected')
      expect(lossEvents.at(-1)?.state).toBe('connected')
      expect(typeof lossEvents.at(-1)?.lostSince).toBe('string')

      // Operations fail with the connection-lost code, not a raw driver error.
      const failure = await lossManager
        .getClient('lost1')
        .db('a')
        .collection('b')
        .findOne({})
        .catch((error: unknown) => toQueryError(error))
      expect(failure).toMatchObject({ code: QUERY_ERROR_CODES.connectionLost })

      // "Reconnect now" while the server is still down keeps the lost mark.
      expect((await lossManager.reconnect('lost1')).lostSince).toBeDefined()

      await server.start(true)
      const status = await lossManager.reconnect('lost1')
      await vi.waitFor(() => expect(lossManager.status('lost1').lostSince).toBeUndefined(), {
        timeout: 15_000,
        interval: 100
      })
      expect(status.state).toBe('connected')
      expect(lossEvents.at(-1)).toMatchObject({ state: 'connected' })
      expect(lossEvents.at(-1)?.lostSince).toBeUndefined()
    } finally {
      await lossManager.closeAll()
      await server.stop()
    }
  }, 60_000)

  it('reconnect opens a closed or failed connection', async () => {
    await store.save(direct('r1', hostOf(standalone.getUri())))
    const status = await manager.reconnect('r1')
    expect(status.state).toBe('connected')
    // Connected and not lost: nothing to do.
    expect(await manager.reconnect('r1')).toEqual(status)
  })
})

describe('ConnectionManager.test', () => {
  it('tests a configuration with a temporary client and closes it', async () => {
    const result = await manager.test(direct('new', hostOf(standalone.getUri())), {})
    expect(result).toMatchObject({ ok: true, topology: 'standalone' })
    expect(result.durationMs).toBeGreaterThanOrEqual(0)
    expect(clients).toHaveLength(1)
    expect(manager.statuses()).toEqual([])
    expect(events).toEqual([])
  })

  it('uses stored secrets for missing ones and the patch to override them', async () => {
    const auth = direct('a1', hostOf(authServer.getUri()), {
      auth: { mechanism: 'DEFAULT', username: ROOT_USER }
    })
    secrets.data.set('a1', { password: ROOT_PASSWORD })
    expect((await manager.test(auth, {})).ok).toBe(true)

    const wrong = await manager.test(auth, { password: 'Bad-Patch-Pw' })
    expect(wrong.ok).toBe(false)
    expect(wrong.error?.code).toBe(CONNECTION_ERROR_CODES.authFailed)
    expect(JSON.stringify(wrong)).not.toContain('Bad-Patch-Pw')

    const removed = await manager.test(auth, { password: null })
    expect(removed.ok).toBe(false)
  })

  it('closes the tunnel after a test through SSH', async () => {
    const result = await manager.test(
      direct('t', hostOf(standalone.getUri()), {
        ssh: {
          enabled: true,
          host: '127.0.0.1',
          port: ssh.port,
          username: ssh.username,
          auth: 'password'
        }
      }),
      { sshPassword: ssh.password }
    )
    expect(result.ok).toBe(true)
    expect(tunnels).toHaveLength(1)
    // The tunnel's local port no longer accepts connections.
    const { connect } = await import('node:net')
    const port = tunnels[0]!.localPort
    await expect(
      new Promise((resolve, reject) => {
        const s = connect(port, '127.0.0.1')
        s.once('connect', () => {
          s.destroy()
          resolve(true)
        })
        s.once('error', reject)
      })
    ).rejects.toThrow()
  })
})

describe('SSH host keys (features/ssh-host-keys.md)', () => {
  function tunnelled(id: string): ConnectionConfig {
    return direct(id, hostOf(standalone.getUri()), {
      ssh: {
        enabled: true,
        host: '127.0.0.1',
        port: ssh.port,
        username: ssh.username,
        auth: 'password'
      }
    })
  }

  it('refuses an unknown host key with its fingerprint, then connects once trusted', async () => {
    await knownHosts.remove('127.0.0.1', ssh.port)
    await store.save(tunnelled('hk1'))
    secrets.data.set('hk1', { sshPassword: ssh.password })

    const refused = await manager.connect('hk1')
    expect(refused.state).toBe('error')
    expect(refused.error).toMatchObject({
      code: SSH_ERROR_CODES.hostKeyUnknown,
      hostKey: { host: '127.0.0.1', port: ssh.port, ...ssh.hostKey }
    })
    expect(refused.error?.hostKey?.knownFingerprint).toBeUndefined()
    // The status event carries the key too, so other windows can show it.
    expect(events.at(-1)?.error?.hostKey?.fingerprint).toBe(ssh.hostKey.fingerprint)
    expect(tunnels).toHaveLength(0)
    expect(allPayloads()).not.toContain(ssh.password)

    await knownHosts.trust({ host: '127.0.0.1', port: ssh.port, ...ssh.hostKey })
    expect((await manager.connect('hk1')).state).toBe('connected')
  })

  it('refuses a changed host key until it is replaced explicitly', async () => {
    const forged = `SHA256:${'Q'.repeat(43)}`
    await writeFile(
      join(dir, KNOWN_HOSTS_FILE),
      JSON.stringify({
        version: 1,
        hosts: [
          {
            host: '127.0.0.1',
            port: ssh.port,
            keyType: 'ssh-ed25519',
            fingerprint: forged,
            addedAt: '2026-01-01'
          }
        ]
      })
    )
    await knownHosts.load()
    await store.save(tunnelled('hk2'))
    secrets.data.set('hk2', { sshPassword: ssh.password })

    const refused = await manager.connect('hk2')
    expect(refused.error).toMatchObject({
      code: SSH_ERROR_CODES.hostKeyMismatch,
      hostKey: {
        fingerprint: ssh.hostKey.fingerprint,
        knownKeyType: 'ssh-ed25519',
        knownFingerprint: forged
      }
    })

    const request = { host: '127.0.0.1', port: ssh.port, ...ssh.hostKey }
    await expect(knownHosts.trust(request)).rejects.toMatchObject({
      code: SSH_ERROR_CODES.hostKeyMismatch
    })
    expect((await manager.connect('hk2')).error?.code).toBe(SSH_ERROR_CODES.hostKeyMismatch)

    await knownHosts.trust({ ...request, replace: true })
    expect(knownHosts.get('127.0.0.1', ssh.port)?.fingerprint).toBe(ssh.hostKey.fingerprint)
    expect((await manager.connect('hk2')).state).toBe('connected')
  })

  it('applies the same check to Test connection', async () => {
    await knownHosts.remove('127.0.0.1', ssh.port)
    const result = await manager.test(tunnelled('hk3'), { sshPassword: ssh.password })
    expect(result.ok).toBe(false)
    expect(result.error).toMatchObject({
      code: SSH_ERROR_CODES.hostKeyUnknown,
      hostKey: { fingerprint: ssh.hostKey.fingerprint }
    })
    await knownHosts.trust({ host: '127.0.0.1', port: ssh.port, ...ssh.hostKey })
    expect((await manager.test(tunnelled('hk3'), { sshPassword: ssh.password })).ok).toBe(true)
  })
})

describe('error helpers', () => {
  it('scrubs URIs and secret values', () => {
    expect(
      scrubMessage('failed mongodb://bob:pw@h:1/x with pw and Key9', {
        password: 'pw',
        sshPassphrase: 'Key9'
      })
    ).toBe('failed mongodb://… with *** and ***')
  })

  it('maps driver-like errors', () => {
    expect(
      mapConnectionError({ name: 'MongoServerError', code: 18, message: 'Authentication failed.' })
        .code
    ).toBe(CONNECTION_ERROR_CODES.authFailed)
    expect(mapConnectionError(new Error('getaddrinfo ENOTFOUND nohost')).code).toBe(
      CONNECTION_ERROR_CODES.hostNotFound
    )
    expect(mapConnectionError(new Error('self-signed certificate in chain')).code).toBe(
      CONNECTION_ERROR_CODES.tls
    )
    expect(mapConnectionError(Object.assign(new Error('x'), { code: 'ENOENT' })).code).toBe(
      CONNECTION_ERROR_CODES.tlsFileUnreadable
    )
    expect(mapConnectionError(new Error('Server selection timed out after 10 ms')).code).toBe(
      CONNECTION_ERROR_CODES.timeout
    )
    expect(mapConnectionError(new Error('weird')).code).toBe(CONNECTION_ERROR_CODES.unknown)
  })

  it('merges secret patches', () => {
    expect(
      mergeSecrets({ password: 'a', sshPassword: 'b' }, { password: 'c', sshPassword: null })
    ).toEqual({
      password: 'c'
    })
  })
})
