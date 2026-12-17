import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '../defaults'
import { parseConnectionUri, type ParseUriResult } from '../uri'
import type { AuthConfig, ConnectionConfig, ConnectionSecrets } from '../../types/connection'
import { buildConnectionUri, parseUriEntry } from './uri-list'

function parsed(uri: string): Extract<ParseUriResult, { ok: true }> {
  const result = parseConnectionUri(uri)
  if (!result.ok) throw new Error(`expected ${uri} to parse, got ${result.code}`)
  return result
}

function config(auth: AuthConfig, patch: Partial<ConnectionConfig> = {}): ConnectionConfig {
  return {
    ...newConnectionConfig('c1', new Date('2026-01-01T00:00:00Z')),
    name: 'C',
    hosts: [{ host: 'db.example.com', port: 27017 }],
    auth,
    ...patch
  }
}

describe('connection strings: authentication mechanisms', () => {
  it('parses X.509 and turns TLS on', () => {
    const { config: c, secrets } = parsed(
      'mongodb://CN%3Dclient@db.example.com/?authMechanism=MONGODB-X509&tlsCertificateKeyFile=%2Fc.pem'
    )
    expect(c.auth).toEqual({ mechanism: 'MONGODB-X509', username: 'CN=client' })
    expect(c.tls.enabled).toBe(true)
    expect(c.tls.certificateFile).toBe('/c.pem')
    expect(secrets).toEqual({})
    expect(parsed('mongodb://h/?authMechanism=MONGODB-X509&tls=false').config.tls.enabled).toBe(
      false
    )
  })

  it('parses LDAP (PLAIN) with its password', () => {
    const { config: c, secrets } = parsed(
      'mongodb://ldap-user:pw@db.example.com/?authMechanism=PLAIN&authSource=%24external'
    )
    expect(c.auth).toEqual({ mechanism: 'PLAIN', username: 'ldap-user' })
    expect(secrets).toEqual({ password: 'pw' })
  })

  it('parses Kerberos properties', () => {
    const { config: c } = parsed(
      'mongodb://user%40EXAMPLE.COM@db.example.com/?authMechanism=GSSAPI&authMechanismProperties=SERVICE_NAME:mongo,SERVICE_REALM:SVC.EXAMPLE.COM,CANONICALIZE_HOST_NAME:true'
    )
    expect(c.auth).toEqual({
      mechanism: 'GSSAPI',
      username: 'user@EXAMPLE.COM',
      kerberos: {
        serviceName: 'mongo',
        serviceRealm: 'SVC.EXAMPLE.COM',
        canonicalizeHostName: 'forwardAndReverse'
      }
    })
    expect(
      parseConnectionUri(
        'mongodb://u@h/?authMechanism=GSSAPI&authMechanismProperties=CANONICALIZE_HOST_NAME:maybe'
      ).ok
    ).toBe(false)
  })

  it('parses AWS from the environment and with an access key and session token', () => {
    expect(parsed('mongodb://h/?authMechanism=MONGODB-AWS').config.auth).toEqual({
      mechanism: 'MONGODB-AWS',
      aws: { source: 'environment' }
    })
    const { config: c, secrets } = parsed(
      'mongodb://AKID:SECRET%2Fkey@h/?authMechanism=MONGODB-AWS&authMechanismProperties=AWS_SESSION_TOKEN:tok%2Ben'
    )
    expect(c.auth).toEqual({
      mechanism: 'MONGODB-AWS',
      aws: { source: 'accessKey' },
      username: 'AKID'
    })
    expect(secrets).toEqual({ password: 'SECRET/key', awsSessionToken: 'tok+en' })
  })

  it('parses OIDC workload identities and the browser flow', () => {
    expect(
      parsed(
        'mongodb+srv://cluster.example.net/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:azure,TOKEN_RESOURCE:api://mongo'
      ).config.auth
    ).toEqual({
      mechanism: 'MONGODB-OIDC',
      oidc: { flow: 'machine', environment: 'azure', tokenResource: 'api://mongo' }
    })
    expect(parsed('mongodb://me@h/?authMechanism=MONGODB-OIDC').config.auth).toEqual({
      mechanism: 'MONGODB-OIDC',
      oidc: { flow: 'browser' },
      username: 'me'
    })
    expect(
      parseConnectionUri(
        'mongodb://h/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:moon'
      ).ok
    ).toBe(false)
  })

  it('keeps a stored URI free of the mechanism properties (they may hold a token)', () => {
    const { config: c, secrets } = parsed(
      'mongodb+srv://AKID:S@cluster.example.net/db?authMechanism=MONGODB-AWS&authMechanismProperties=AWS_SESSION_TOKEN:tok&w=majority'
    )
    expect(c.uri).toBe('mongodb+srv://cluster.example.net/db?authMechanism=MONGODB-AWS&w=majority')
    expect(secrets.awsSessionToken).toBe('tok')
  })

  it('import warns when secrets are included', () => {
    const result = parseUriEntry(
      'mongodb://AKID@h/?authMechanism=MONGODB-AWS&authMechanismProperties=AWS_SESSION_TOKEN:t'
    )
    expect(result.ok && result.entry.warnings.map((w) => w.code)).toEqual([
      'passwordIncluded',
      'passwordMissing'
    ])
  })
})

describe('export and round trip', () => {
  const cases: [string, AuthConfig, ConnectionSecrets, Partial<ConnectionConfig>][] = [
    ['SCRAM', { mechanism: 'SCRAM-SHA-256', username: 'u', authSource: 'db' }, {}, {}],
    [
      'X.509',
      { mechanism: 'MONGODB-X509', username: 'CN=client' },
      {},
      {
        tls: {
          enabled: true,
          certificateFile: '/c.pem',
          allowInvalidCertificates: false,
          allowInvalidHostnames: false
        }
      }
    ],
    ['LDAP', { mechanism: 'PLAIN', username: 'ldap' }, { password: 'pw' }, {}],
    [
      'Kerberos',
      {
        mechanism: 'GSSAPI',
        username: 'u@EXAMPLE.COM',
        kerberos: { serviceName: 'mongo', serviceRealm: 'R', canonicalizeHostName: 'forward' }
      },
      {},
      {}
    ],
    ['AWS environment', { mechanism: 'MONGODB-AWS', aws: { source: 'environment' } }, {}, {}],
    [
      'AWS access key',
      { mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' },
      { password: 'S/K', awsSessionToken: 'tok' },
      {}
    ],
    [
      'OIDC azure',
      {
        mechanism: 'MONGODB-OIDC',
        username: 'client-id',
        oidc: { flow: 'machine', environment: 'azure', tokenResource: 'api://mongo' }
      },
      {},
      {}
    ],
    ['OIDC browser', { mechanism: 'MONGODB-OIDC', oidc: { flow: 'browser' } }, {}, {}]
  ]

  for (const [name, auth, secrets, patch] of cases) {
    it(`round-trips ${name}`, () => {
      const original = config(auth, patch)
      const uri = buildConnectionUri(original, secrets)
      const back = parsed(uri)
      expect(back.config.auth).toEqual(auth)
      expect(back.secrets).toEqual(secrets)
      expect(back.config.tls.enabled).toBe(original.tls.enabled)
    })
  }

  it('writes secrets only when given', () => {
    const aws = config({ mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' })
    expect(buildConnectionUri(aws)).toBe(
      'mongodb://AKID@db.example.com:27017/?directConnection=true&authMechanism=MONGODB-AWS'
    )
    const ldap = config({ mechanism: 'PLAIN', username: 'ldap' })
    expect(buildConnectionUri(ldap)).toBe(
      'mongodb://ldap@db.example.com:27017/?directConnection=true&authSource=%24external&authMechanism=PLAIN'
    )
    // X.509 never carries a password.
    const x509 = config({ mechanism: 'MONGODB-X509', username: 'CN=c' })
    expect(buildConnectionUri(x509, { password: 'nope' })).not.toContain('nope')
  })
})
