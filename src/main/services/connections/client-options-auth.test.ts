import { newConnectionConfig } from '@shared/connections/defaults'
import type { AuthConfig, ConnectionConfig, ConnectionSecrets } from '@shared/types/connection'
import { MongoClient } from 'mongodb'
import { describe, expect, it } from 'vitest'
import { applyAuthCallbacks } from './auth-callbacks'
import {
  CLIENT_OPTIONS_ERROR_CODES,
  ClientOptionsError,
  buildClientOptions
} from './client-options'

function config(auth: AuthConfig, patch: Partial<ConnectionConfig> = {}): ConnectionConfig {
  return { ...newConnectionConfig('c1', new Date(0)), name: 'X', auth, ...patch }
}

const TLS_CERT = {
  enabled: true,
  certificateFile: '/certs/client.pem',
  allowInvalidCertificates: false,
  allowInvalidHostnames: false
}

function build(auth: AuthConfig, secrets: ConnectionSecrets = {}, patch = {}) {
  return buildClientOptions(config(auth, patch), secrets)
}

/** The options are accepted by the driver (parsed, not connected). */
function driverAccepts(uri: string, options: object): void {
  expect(() => new MongoClient(uri, options)).not.toThrow()
}

describe('buildClientOptions: authentication mechanisms', () => {
  it('SCRAM and DEFAULT keep their behaviour', () => {
    const scram = build(
      { mechanism: 'SCRAM-SHA-1', username: 'u', authSource: 'db' },
      { password: 'p' }
    )
    expect(scram.options.auth).toEqual({ username: 'u', password: 'p' })
    expect(scram.options.authSource).toBe('db')
    expect(scram.options.authMechanism).toBe('SCRAM-SHA-1')
    expect(scram.options.authMechanismProperties).toBeUndefined()
    expect(scram.callbacks).toBeUndefined()
    const negotiated = build({ mechanism: 'DEFAULT', username: 'u' }, { password: 'p' })
    expect(negotiated.options.authMechanism).toBeUndefined()
    expect(negotiated.options.authSource).toBe('admin')
    // SCRAM without a user name: no authentication (as before).
    expect(build({ mechanism: 'SCRAM-SHA-256' }).options.auth).toBeUndefined()
  })

  it('X.509 uses the TLS client certificate and an optional subject', () => {
    const { uri, options } = build({ mechanism: 'MONGODB-X509' }, {}, { tls: TLS_CERT })
    expect(options.authMechanism).toBe('MONGODB-X509')
    expect(options.authSource).toBe('$external')
    expect(options.auth).toBeUndefined()
    expect(options.tlsCertificateKeyFile).toBe('/certs/client.pem')
    driverAccepts(uri, options)
    const subject = build(
      { mechanism: 'MONGODB-X509', username: 'CN=client,O=Example' },
      { password: 'ignored' },
      { tls: TLS_CERT }
    )
    expect(subject.options.auth).toEqual({ username: 'CN=client,O=Example', password: undefined })
    driverAccepts(subject.uri, subject.options)
  })

  it('X.509 without TLS or certificate is refused', () => {
    for (const tls of [
      { ...TLS_CERT, enabled: false },
      { enabled: true, allowInvalidCertificates: false, allowInvalidHostnames: false }
    ]) {
      try {
        build({ mechanism: 'MONGODB-X509' }, {}, { tls })
        expect.unreachable()
      } catch (error) {
        expect(error).toBeInstanceOf(ClientOptionsError)
        expect((error as ClientOptionsError).code).toBe(
          CLIENT_OPTIONS_ERROR_CODES.x509NeedsCertificate
        )
      }
    }
  })

  it('LDAP authenticates with PLAIN against $external', () => {
    const { uri, options } = build({ mechanism: 'PLAIN', username: 'ldap' }, { password: 'pw' })
    expect(options.authMechanism).toBe('PLAIN')
    expect(options.authSource).toBe('$external')
    expect(options.auth).toEqual({ username: 'ldap', password: 'pw' })
    driverAccepts(uri, options)
  })

  it('Kerberos passes the principal, an optional password and the service properties', () => {
    const { uri, options } = build({
      mechanism: 'GSSAPI',
      username: 'user@EXAMPLE.COM',
      kerberos: {
        serviceName: 'mongo',
        serviceRealm: 'SVC.EXAMPLE.COM',
        canonicalizeHostName: 'forward'
      }
    })
    expect(options.authMechanism).toBe('GSSAPI')
    expect(options.authSource).toBe('$external')
    expect(options.auth).toEqual({ username: 'user@EXAMPLE.COM', password: undefined })
    expect(options.authMechanismProperties).toEqual({
      SERVICE_NAME: 'mongo',
      SERVICE_REALM: 'SVC.EXAMPLE.COM',
      CANONICALIZE_HOST_NAME: 'forward'
    })
    driverAccepts(uri, options)
    const withPassword = build({ mechanism: 'GSSAPI', username: 'u@R' }, { password: 'pw' })
    expect(withPassword.options.auth).toEqual({ username: 'u@R', password: 'pw' })
    expect(withPassword.options.authMechanismProperties).toBeUndefined()
  })

  it('AWS from the environment sets only the mechanism', () => {
    const { uri, options, callbacks } = build(
      { mechanism: 'MONGODB-AWS', aws: { source: 'environment' } },
      { password: 'stale' }
    )
    expect(options.authMechanism).toBe('MONGODB-AWS')
    expect(options.auth).toBeUndefined()
    expect(callbacks).toBeUndefined()
    driverAccepts(uri, options)
  })

  it('AWS with an access key goes through a credential provider, never user/password', async () => {
    const settings = build(
      { mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKIDEXAMPLE' },
      { password: 'secret-key', awsSessionToken: 'session' }
    )
    expect(settings.options.auth).toBeUndefined()
    // Plain data: the settings can be sent to the SmartShell worker.
    expect(structuredClone(settings)).toEqual(settings)
    expect(settings.callbacks).toEqual({
      aws: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-key', sessionToken: 'session' }
    })
    applyAuthCallbacks(settings.options, settings.callbacks)
    expect(await settings.options.authMechanismProperties?.AWS_CREDENTIAL_PROVIDER?.()).toEqual({
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'secret-key',
      sessionToken: 'session'
    })
    driverAccepts(settings.uri, settings.options)
  })

  it('OIDC workload identities set the environment and token resource', () => {
    const azure = build({
      mechanism: 'MONGODB-OIDC',
      username: 'client-id',
      oidc: { flow: 'machine', environment: 'azure', tokenResource: 'api://mongo' }
    })
    expect(azure.options.authMechanism).toBe('MONGODB-OIDC')
    expect(azure.options.authSource).toBe('$external')
    expect(azure.options.auth).toEqual({ username: 'client-id', password: undefined })
    expect(azure.options.authMechanismProperties).toEqual({
      ENVIRONMENT: 'azure',
      TOKEN_RESOURCE: 'api://mongo'
    })
    driverAccepts(azure.uri, azure.options)
    const k8s = build({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'machine', environment: 'k8s' } })
    expect(k8s.options.authMechanismProperties).toEqual({ ENVIRONMENT: 'k8s' })
    driverAccepts(k8s.uri, k8s.options)
  })

  it('OIDC browser sign-in leaves the callback to the caller', () => {
    const plain = build({ mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } })
    expect(plain.options.authMechanism).toBe('MONGODB-OIDC')
    expect(plain.options.authMechanismProperties).toBeUndefined()
    const trusted = build({
      mechanism: 'MONGODB-OIDC',
      username: 'me@example.com',
      oidc: { flow: 'browser', trustedEndpoint: true }
    })
    expect(trusted.options.authMechanismProperties).toEqual({ ALLOWED_HOSTS: ['*'] })
    expect(trusted.options.auth).toEqual({ username: 'me@example.com', password: undefined })
    const options = {
      ...trusted.options,
      authMechanismProperties: {
        ...trusted.options.authMechanismProperties,
        OIDC_HUMAN_CALLBACK: () => Promise.resolve({ accessToken: 't' })
      }
    }
    driverAccepts(trusted.uri, options)
  })
})
