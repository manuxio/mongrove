import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MongoClient, type MongoClientOptions, type OIDCCallbackFunction } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { newConnectionConfig } from '@shared/connections/defaults'
import type { AuthConfig, ConnectionConfig, ConnectionSecrets } from '@shared/types/connection'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { IpcRequestError } from '../../ipc/errors'
import { CLIENT_OPTIONS_ERROR_CODES } from './client-options'
import { CONNECTION_ERROR_CODES, mapConnectionError } from './connection-errors'
import { AUTH_SETUP_ERROR_CODES, ConnectionManager } from './connection-manager'
import { ConnectionStore } from './connection-store'
import { KnownHostsStore } from './known-hosts-store'
import type { OidcBrowserProvider } from './oidc-browser'

const ROOT_USER = 'root'
const ROOT_PASSWORD = 'root-Secret-123'
/** A user with both SCRAM credentials (the root user only has SCRAM-SHA-256). */
const SCRAM_USER = 'both'
const SCRAM_PASSWORD = 'both-Secret-456'

let plain: MongoMemoryServer
let authServer: MongoMemoryServer

beforeAll(async () => {
  ;[plain, authServer] = await Promise.all([
    MongoMemoryServer.create(),
    MongoMemoryServer.create({
      auth: { enable: true, customRootName: ROOT_USER, customRootPwd: ROOT_PASSWORD }
    })
  ])
  const admin = new MongoClient(authServer.getUri(), {
    auth: { username: ROOT_USER, password: ROOT_PASSWORD }
  })
  try {
    await admin.db('admin').command({
      createUser: SCRAM_USER,
      pwd: SCRAM_PASSWORD,
      roles: ['readAnyDatabase'],
      mechanisms: ['SCRAM-SHA-1', 'SCRAM-SHA-256']
    })
  } finally {
    await admin.close()
  }
}, 180_000)

afterAll(async () => {
  await Promise.all([plain?.stop(), authServer?.stop()])
})

function portOf(server: MongoMemoryServer): number {
  return Number(new URL(server.getUri()).port)
}

class FakeSecrets {
  readonly data = new Map<string, ConnectionSecrets>()
  get(id: string): ConnectionSecrets {
    return { ...this.data.get(id) }
  }
}

/** Fake OIDC browser sign-in: a fixed callback and token. */
function fakeOidc(token?: string): OidcBrowserProvider & { callback: OIDCCallbackFunction } {
  const callback: OIDCCallbackFunction = () => Promise.resolve({ accessToken: token ?? 't' })
  return {
    callback,
    callbackFor: () => callback,
    accessToken: () => token,
    forget: () => Promise.resolve(),
    dispose: () => Promise.resolve()
  }
}

let dir: string
let store: ConnectionStore
let secrets: FakeSecrets
let knownHosts: KnownHostsStore
let seen: MongoClientOptions[]

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-auth-'))
  store = new ConnectionStore(dir)
  await store.load()
  secrets = new FakeSecrets()
  knownHosts = new KnownHostsStore(dir)
  await knownHosts.load()
  seen = []
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function config(id: string, auth: AuthConfig, port: number): ConnectionConfig {
  return {
    ...newConnectionConfig(id, new Date(0)),
    name: id,
    hosts: [{ host: '127.0.0.1', port }],
    auth
  }
}

/** A manager whose clients use the real options (driver auth included). */
function realManager(oidcBrowser?: OidcBrowserProvider): ConnectionManager {
  return new ConnectionManager({
    store,
    secrets,
    knownHosts,
    ...(oidcBrowser ? { oidcBrowser } : {}),
    createClient: (uri, options) => {
      seen.push(options)
      return new MongoClient(uri, { ...options, serverSelectionTimeoutMS: 2000 })
    }
  })
}

/**
 * A manager that records the options but connects without authentication to a plain
 * server: for mechanisms the test server cannot run.
 */
function recordingManager(oidcBrowser?: OidcBrowserProvider): ConnectionManager {
  return new ConnectionManager({
    store,
    secrets,
    knownHosts,
    ...(oidcBrowser ? { oidcBrowser } : {}),
    createClient: (_uri, options) => {
      seen.push(options)
      return new MongoClient(plain.getUri(), { serverSelectionTimeoutMS: 2000 })
    }
  })
}

describe('SCRAM regressions', () => {
  for (const mechanism of ['DEFAULT', 'SCRAM-SHA-256', 'SCRAM-SHA-1'] as const) {
    it(`connects with ${mechanism}`, async () => {
      const manager = realManager()
      await store.save(config('s1', { mechanism, username: SCRAM_USER }, portOf(authServer)))
      secrets.data.set('s1', { password: SCRAM_PASSWORD })
      const status = await manager.connect('s1')
      expect(status.error).toBeUndefined()
      expect(status.state).toBe('connected')
      await manager.closeAll()
    })
  }

  it('still reports a wrong password as authFailed', async () => {
    const manager = realManager()
    const result = await manager.test(
      config('s2', { mechanism: 'SCRAM-SHA-256', username: ROOT_USER }, portOf(authServer)),
      { password: 'Wrong-Pw-1' }
    )
    expect(result.error?.code).toBe(CONNECTION_ERROR_CODES.authFailed)
  })
})

describe('other mechanisms', () => {
  it('reports X.509 without a client certificate before connecting', async () => {
    const manager = realManager()
    const result = await manager.test(config('x1', { mechanism: 'MONGODB-X509' }, 1), {})
    expect(result.error?.code).toBe(CLIENT_OPTIONS_ERROR_CODES.x509NeedsCertificate)
    expect(seen).toEqual([])
  })

  it('reports Kerberos as unavailable when the kerberos module is missing', async (ctx) => {
    try {
      createRequire(import.meta.url).resolve('kerberos')
      ctx.skip()
    } catch {
      // Not installed: the expected case of this build.
    }
    const manager = realManager()
    const result = await manager.test(
      config('k1', { mechanism: 'GSSAPI', username: 'user@EXAMPLE.COM' }, portOf(plain)),
      {}
    )
    expect(result.error?.code).toBe(CONNECTION_ERROR_CODES.mechanismUnavailable)
  })

  it('gives the driver the AWS access key through a provider', async () => {
    const manager = recordingManager()
    const result = await manager.test(
      config(
        'a1',
        { mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' },
        portOf(plain)
      ),
      { password: 'secret-key' }
    )
    expect(result.ok).toBe(true)
    const provider = seen[0]?.authMechanismProperties?.AWS_CREDENTIAL_PROVIDER
    expect(await provider?.()).toEqual({ accessKeyId: 'AKID', secretAccessKey: 'secret-key' })
    expect(seen[0]?.auth).toBeUndefined()
  })

  it('adds the OIDC browser callback in the desktop app', async () => {
    const oidc = fakeOidc()
    const manager = recordingManager(oidc)
    await manager.test(
      config('o1', { mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } }, portOf(plain)),
      {}
    )
    expect(seen[0]?.authMechanismProperties?.OIDC_HUMAN_CALLBACK).toBe(oidc.callback)
  })

  it('refuses the OIDC browser sign-in without a provider (server mode)', async () => {
    const manager = recordingManager()
    const result = await manager.test(
      config('o2', { mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } }, portOf(plain)),
      {}
    )
    expect(result.error?.code).toBe(AUTH_SETUP_ERROR_CODES.oidcBrowserUnavailable)
  })
})

describe('SmartShell client settings', () => {
  it('refuses identities of the computer (AWS environment, Kerberos, OIDC workload)', async () => {
    const manager = recordingManager()
    const ambient: AuthConfig[] = [
      { mechanism: 'MONGODB-AWS', aws: { source: 'environment' } },
      { mechanism: 'GSSAPI', username: 'u@R' },
      { mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'k8s' } }
    ]
    for (const [i, auth] of ambient.entries()) {
      const id = `amb${i}`
      await store.save(config(id, auth, portOf(plain)))
      expect((await manager.connect(id)).state).toBe('connected')
      const error = await manager.separateClientSettings(id, 'shell').catch((e: unknown) => e)
      expect(error).toBeInstanceOf(IpcRequestError)
      expect((error as IpcRequestError).code).toBe(AUTH_SETUP_ERROR_CODES.shellAuthUnsupported)
    }
    await manager.closeAll()
  })

  it('derives the mechanism from the connection string too', async () => {
    const manager = realManager()
    const id = 'uri-aws'
    const plainUri = `mongodb://127.0.0.1:${portOf(plain)},127.0.0.1:${portOf(plain)}/`
    const base: ConnectionConfig = {
      ...config(id, { mechanism: 'none' }, portOf(plain)),
      kind: 'uri',
      hosts: [],
      uri: plainUri
    }
    await store.save(base)
    expect((await manager.connect(id)).state).toBe('connected')
    // A string that names an ambient mechanism (saved before the allow list, or by hand).
    await store.save({ ...base, uri: `${plainUri}?authMechanism=MONGODB-AWS` })
    const error = await manager.separateClientSettings(id, 'shell').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(IpcRequestError)
    expect((error as IpcRequestError).code).toBe(AUTH_SETUP_ERROR_CODES.shellAuthUnsupported)
    await manager.closeAll()
  })

  it('refuses to connect with options outside the allow list in the string', async () => {
    const manager = realManager()
    await store.save({
      ...config('uri-file', { mechanism: 'none' }, portOf(plain)),
      kind: 'uri',
      hosts: [],
      uri: `mongodb://127.0.0.1:${portOf(plain)},127.0.0.1:${portOf(plain)}/?tls=true&tlsCAFile=/etc/passwd`
    })
    const status = await manager.connect('uri-file')
    expect(status.state).toBe('error')
    expect(status.error?.code).toBe(CLIENT_OPTIONS_ERROR_CODES.uriOptionNotAllowed)
    expect(seen).toEqual([])
  })

  it('passes an AWS access key and an OIDC token as plain data', async () => {
    const manager = recordingManager(fakeOidc('access-token'))
    await store.save(
      config(
        'aws',
        { mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' },
        portOf(plain)
      )
    )
    secrets.data.set('aws', { password: 'sk', awsSessionToken: 'st' })
    await store.save(
      config('oidc', { mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } }, portOf(plain))
    )
    await manager.connect('aws')
    await manager.connect('oidc')
    const aws = await manager.separateClientSettings('aws', 'shell')
    expect(structuredClone(aws)).toEqual(aws)
    expect(aws.callbacks).toEqual({
      aws: { accessKeyId: 'AKID', secretAccessKey: 'sk', sessionToken: 'st' }
    })
    const oidc = await manager.separateClientSettings('oidc', 'shell')
    expect(structuredClone(oidc)).toEqual(oidc)
    expect(oidc.callbacks).toEqual({ oidcAccessToken: 'access-token' })
    await manager.closeAll()
  })
})

describe('error mapping', () => {
  it('maps missing optional modules', () => {
    expect(
      mapConnectionError({
        name: 'MongoMissingDependencyError',
        message: 'Optional module `kerberos` not found'
      }).code
    ).toBe(CONNECTION_ERROR_CODES.mechanismUnavailable)
  })
})
