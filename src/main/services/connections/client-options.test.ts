import { newConnectionConfig } from '@shared/connections/defaults'
import type { ConnectionConfig } from '@shared/types/connection'
import { describe, expect, it } from 'vitest'
import {
  APP_NAME,
  CLIENT_OPTIONS_ERROR_CODES,
  ClientOptionsError,
  SERVER_SELECTION_TIMEOUT_MS,
  buildClientOptions,
  loadSeparateTlsKey,
  materializeTlsFiles,
  tunnelTarget
} from './client-options'

function config(patch: Partial<ConnectionConfig> = {}): ConnectionConfig {
  return { ...newConnectionConfig('c1', new Date(0)), name: 'X', ...patch }
}

const TUNNEL = { host: '127.0.0.1', port: 50123 }

describe('buildClientOptions', () => {
  it('refuses a connection string with options outside the allow list', () => {
    for (const option of [
      'tlsCAFile=/etc/passwd',
      'tlsCertificateKeyFile=/etc/key.pem',
      'tlsCertificateKeyFilePassword=kp',
      'tlsInsecure=true',
      'authMechanism=MONGODB-AWS',
      'authMechanismProperties=ENVIRONMENT:azure',
      'proxyHost=evil.example'
    ]) {
      const build = (): unknown =>
        buildClientOptions(config({ kind: 'uri', uri: `mongodb://a,b/?w=1&${option}` }), {})
      expect(build).toThrow(ClientOptionsError)
      try {
        build()
      } catch (error) {
        expect((error as ClientOptionsError).code).toBe(
          CLIENT_OPTIONS_ERROR_CODES.uriOptionNotAllowed
        )
      }
    }
    expect(
      buildClientOptions(config({ kind: 'uri', uri: 'mongodb://a,b/?w=1&retryWrites=true' }), {})
        .uri
    ).toBe('mongodb://a,b/?w=1&retryWrites=true')
  })

  it('direct connection', () => {
    const { uri, options } = buildClientOptions(
      config({ hosts: [{ host: '10.0.0.11', port: 27018 }] }),
      {}
    )
    expect(uri).toBe('mongodb://10.0.0.11:27018/')
    expect(options).toEqual({
      appName: APP_NAME,
      serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
      readPreference: 'primary',
      directConnection: true,
      tls: false
    })
  })

  it('replica set with seed list and read preference', () => {
    const { uri, options } = buildClientOptions(
      config({
        kind: 'replicaSet',
        replicaSetName: 'rs0',
        readPreference: 'secondaryPreferred',
        hosts: [
          { host: 'a', port: 1 },
          { host: '::1', port: 2 }
        ]
      }),
      {}
    )
    expect(uri).toBe('mongodb://a:1,[::1]:2/')
    expect(options.replicaSet).toBe('rs0')
    expect(options.directConnection).toBeUndefined()
    expect(options.readPreference).toBe('secondaryPreferred')
  })

  it('uri kind: strips credentials from the URI and passes auth in options', () => {
    const { uri, options } = buildClientOptions(
      config({
        kind: 'uri',
        hosts: [],
        uri: 'mongodb+srv://olduser@cluster0.example.net/db?w=majority',
        auth: { mechanism: 'DEFAULT', username: 'bob' },
        tls: { enabled: true, allowInvalidCertificates: false, allowInvalidHostnames: false }
      }),
      { password: 'p@ss:/' }
    )
    expect(uri).toBe('mongodb+srv://cluster0.example.net/db?w=majority')
    expect(options.auth).toEqual({ username: 'bob', password: 'p@ss:/' })
    expect(options.authSource).toBe('admin')
    expect(options.authMechanism).toBeUndefined()
    expect(options.tls).toBe(true)
  })

  it('auth mechanism and authSource; none means no auth', () => {
    const scram = buildClientOptions(
      config({ auth: { mechanism: 'SCRAM-SHA-1', username: 'u', authSource: 'db1' } }),
      { password: 'p' }
    ).options
    expect(scram.auth).toEqual({ username: 'u', password: 'p' })
    expect(scram.authSource).toBe('db1')
    expect(scram.authMechanism).toBe('SCRAM-SHA-1')

    const none = buildClientOptions(config({ auth: { mechanism: 'none', username: 'u' } }), {
      password: 'p'
    }).options
    expect(none.auth).toBeUndefined()
    expect(none.authSource).toBeUndefined()
  })

  it('TLS options with a combined certificate/key file', () => {
    const { options } = buildClientOptions(
      config({
        tls: {
          enabled: true,
          caFile: '/ca.pem',
          certificateFile: '/client.pem',
          allowInvalidCertificates: true,
          allowInvalidHostnames: true
        }
      }),
      { tlsKeyPassphrase: 'kp' }
    )
    expect(options).toMatchObject({
      tls: true,
      tlsCAFile: '/ca.pem',
      tlsCertificateKeyFile: '/client.pem',
      tlsCertificateKeyFilePassword: 'kp',
      tlsAllowInvalidCertificates: true,
      tlsAllowInvalidHostnames: true
    })
  })

  it('TLS with a separate key file uses passphrase and loads cert/key', async () => {
    const c = config({
      tls: {
        enabled: true,
        certificateFile: '/c.pem',
        keyFile: '/k.pem',
        allowInvalidCertificates: false,
        allowInvalidHostnames: false
      }
    })
    const { options } = buildClientOptions(c, { tlsKeyPassphrase: 'kp' })
    expect(options.tlsCertificateKeyFile).toBeUndefined()
    expect(options.passphrase).toBe('kp')
    await loadSeparateTlsKey(c, options, (path) => Promise.resolve(Buffer.from(`data:${path}`)))
    expect((options.cert as Buffer).toString()).toBe('data:/c.pem')
    expect((options.key as Buffer).toString()).toBe('data:/k.pem')
  })

  it('TLS options are ignored when TLS is off', () => {
    const { options } = buildClientOptions(
      config({
        tls: {
          enabled: false,
          caFile: '/ca.pem',
          allowInvalidCertificates: true,
          allowInvalidHostnames: true
        }
      }),
      {}
    )
    expect(options.tls).toBe(false)
    expect(options.tlsCAFile).toBeUndefined()
    expect(options.tlsAllowInvalidCertificates).toBeUndefined()
  })

  it('through a tunnel: local endpoint with directConnection, no replicaSet', () => {
    const rs = config({
      kind: 'replicaSet',
      replicaSetName: 'rs0',
      hosts: [
        { host: 'db1.internal', port: 27017 },
        { host: 'db2.internal', port: 27017 }
      ],
      tls: { enabled: true, allowInvalidCertificates: false, allowInvalidHostnames: false }
    })
    const { uri, options } = buildClientOptions(rs, {}, TUNNEL)
    expect(uri).toBe('mongodb://127.0.0.1:50123/')
    expect(options.directConnection).toBe(true)
    expect(options.replicaSet).toBeUndefined()
    expect(options.servername).toBe('db1.internal')
    expect(tunnelTarget(rs)).toEqual({ host: 'db1.internal', port: 27017 })
  })

  it('tunnel target of a uri; SRV cannot be tunnelled', () => {
    expect(tunnelTarget(config({ kind: 'uri', hosts: [], uri: 'mongodb://m:2,n/' }))).toEqual({
      host: 'm',
      port: 2
    })
    expect(() =>
      tunnelTarget(config({ kind: 'uri', hosts: [], uri: 'mongodb+srv://c.example.net' }))
    ).toThrow(ClientOptionsError)
  })

  it('never puts secrets in the URI', () => {
    const secrets = {
      password: 'pw1',
      tlsKeyPassphrase: 'kp1',
      sshPassword: 's',
      sshPassphrase: 'q'
    }
    for (const c of [
      config({ auth: { mechanism: 'DEFAULT', username: 'u' } }),
      config({
        kind: 'uri',
        hosts: [],
        uri: 'mongodb://u@h/',
        auth: { mechanism: 'DEFAULT', username: 'u' }
      })
    ]) {
      expect(buildClientOptions(c, secrets).uri).not.toContain('pw1')
    }
  })
})

describe('materializeTlsFiles', () => {
  const read = (path: string): Promise<Buffer> => Promise.resolve(Buffer.from(`content of ${path}`))
  const tls = (patch: Partial<ConnectionConfig['tls']>): ConnectionConfig =>
    config({
      tls: {
        enabled: true,
        allowInvalidCertificates: false,
        allowInvalidHostnames: false,
        ...patch
      }
    })

  it('replaces CA and combined certificate paths with their content', async () => {
    const c = tls({ caFile: 'upload:ca', certificateFile: 'upload:cert' })
    const { options } = buildClientOptions(c, { tlsKeyPassphrase: 'pp' })
    await materializeTlsFiles(c, options, read)
    expect(options.tlsCAFile).toBeUndefined()
    expect(options.tlsCertificateKeyFile).toBeUndefined()
    expect(options.tlsCertificateKeyFilePassword).toBeUndefined()
    expect((options.ca as Buffer).toString()).toBe('content of upload:ca')
    expect((options.cert as Buffer).toString()).toBe('content of upload:cert')
    expect((options.key as Buffer).toString()).toBe('content of upload:cert')
    expect(options.passphrase).toBe('pp')
  })

  it('loads a separate key file through the same reader', async () => {
    const c = tls({ certificateFile: 'upload:cert', keyFile: 'upload:key' })
    const { options } = buildClientOptions(c, {})
    await materializeTlsFiles(c, options, read)
    expect((options.cert as Buffer).toString()).toBe('content of upload:cert')
    expect((options.key as Buffer).toString()).toBe('content of upload:key')
  })
})
