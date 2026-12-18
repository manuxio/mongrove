import { describe, expect, it } from 'vitest'
import type { AuthConfig } from '../types/connection'
import { usesAmbientIdentity } from './auth-mechanisms'
import {
  URI_ERROR_CODES,
  describeUri,
  disallowedStoredUriOptions,
  effectiveAuth,
  liftUriOptions,
  parseConnectionUri,
  storedUriOnly,
  stripUriCredentials,
  uriHasPassword,
  type ParseUriResult
} from './uri'

function ok(uri: string): Extract<ParseUriResult, { ok: true }> {
  const result = parseConnectionUri(uri)
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`)
  return result
}

function code(uri: string): string {
  const result = parseConnectionUri(uri)
  if (result.ok) throw new Error('expected an error')
  return result.code
}

describe('parseConnectionUri', () => {
  it('parses a single host as a direct connection', () => {
    const { config, secrets } = ok('mongodb://10.0.0.11:27018')
    expect(config.kind).toBe('direct')
    expect(config.hosts).toEqual([{ host: '10.0.0.11', port: 27018 }])
    expect(config.name).toBe('10.0.0.11')
    expect(config.auth).toEqual({ mechanism: 'none' })
    expect(config.tls.enabled).toBe(false)
    expect(config.readPreference).toBe('primary')
    expect(config.uri).toBeUndefined()
    expect(secrets).toEqual({})
  })

  it('defaults the port to 27017 and accepts a trailing slash', () => {
    expect(ok('mongodb://localhost/').config.hosts).toEqual([{ host: 'localhost', port: 27017 }])
  })

  it('parses a replica set seed list', () => {
    const { config } = ok('mongodb://a:1,b:2,c?replicaSet=rs0&readPreference=secondaryPreferred')
    expect(config.kind).toBe('replicaSet')
    expect(config.replicaSetName).toBe('rs0')
    expect(config.hosts).toEqual([
      { host: 'a', port: 1 },
      { host: 'b', port: 2 },
      { host: 'c', port: 27017 }
    ])
    expect(config.readPreference).toBe('secondaryPreferred')
    expect(config.name).toBe('a')
  })

  it('uses directConnection=true to make a direct connection even with a replica set', () => {
    const { config } = ok('mongodb://a:1/?replicaSet=rs0&directConnection=true')
    expect(config.kind).toBe('direct')
    expect(config.hosts).toEqual([{ host: 'a', port: 1 }])
  })

  it('keeps several hosts without replica set as a uri connection', () => {
    const { config } = ok('mongodb://u:p@m1:27017,m2:27018/?tls=true')
    expect(config.kind).toBe('uri')
    // TLS is a structured setting: it never stays in the stored string.
    expect(config.uri).toBe('mongodb://m1:27017,m2:27018/')
    expect(config.tls.enabled).toBe(true)
    expect(config.hosts).toEqual([])
  })

  it('decodes credentials and keeps the password out of the config', () => {
    const { config, secrets } = ok(
      'mongodb://us%40er:p%40ss%3Aw%2Frd@host:27017/mydb?authMechanism=SCRAM-SHA-256'
    )
    expect(config.auth).toEqual({
      mechanism: 'SCRAM-SHA-256',
      username: 'us@er',
      authSource: 'mydb'
    })
    expect(secrets).toEqual({ password: 'p@ss:w/rd' })
    expect(JSON.stringify(config)).not.toContain('p@ss')
  })

  it('accepts an unencoded "/" and "@" in the password (last @ wins)', () => {
    const { config, secrets } = ok('mongodb://user:pa/ss@word@host')
    expect(config.hosts).toEqual([{ host: 'host', port: 27017 }])
    expect(secrets.password).toBe('pa/ss@word')
  })

  it('prefers authSource over the path database', () => {
    const { config } = ok('mongodb://u:p@h/db1?authSource=admin2')
    expect(config.auth.authSource).toBe('admin2')
    expect(config.auth.mechanism).toBe('DEFAULT')
  })

  it('ignores the path database as authSource without credentials', () => {
    expect(ok('mongodb://h/db1').config.auth).toEqual({ mechanism: 'none' })
  })

  it('parses mongodb+srv as a uri connection without credentials and with TLS on', () => {
    const { config, secrets } = ok(
      'mongodb+srv://admin:s3cret@cluster0.example.net/app?retryWrites=true&w=majority'
    )
    expect(config.kind).toBe('uri')
    expect(config.uri).toBe('mongodb+srv://cluster0.example.net/app?retryWrites=true&w=majority')
    expect(config.tls.enabled).toBe(true)
    expect(config.name).toBe('cluster0.example.net')
    expect(config.auth.username).toBe('admin')
    expect(config.auth.authSource).toBe('app')
    expect(secrets.password).toBe('s3cret')
    expect(config.uri).not.toContain('s3cret')
    expect(config.uri).not.toContain('admin')
  })

  it('lets tls=false override the SRV default', () => {
    expect(ok('mongodb+srv://h.example.net/?tls=false').config.tls.enabled).toBe(false)
  })

  it('parses TLS options (tls / ssl / insecure / files)', () => {
    const { config, secrets } = ok(
      'mongodb://h/?ssl=true&tlsAllowInvalidCertificates=true&tlsCAFile=C%3A%5Cca.pem' +
        '&tlsCertificateKeyFile=/c.pem&tlsCertificateKeyFilePassword=kp'
    )
    expect(config.tls).toEqual({
      enabled: true,
      allowInvalidCertificates: true,
      allowInvalidHostnames: false,
      caFile: 'C:\\ca.pem',
      certificateFile: '/c.pem'
    })
    expect(secrets.tlsKeyPassphrase).toBe('kp')
    expect(ok('mongodb://h/?tls=true&tlsInsecure=true').config.tls).toMatchObject({
      allowInvalidCertificates: true,
      allowInvalidHostnames: true
    })
    expect(ok('mongodb://h/?TLS=TRUE&tlsallowinvalidhostnames=true').config.tls).toMatchObject({
      enabled: true,
      allowInvalidHostnames: true
    })
  })

  it('removes the key file password from a stored uri', () => {
    const { config } = ok('mongodb+srv://h.example.net/?tlsCertificateKeyFilePassword=kp&w=1')
    expect(config.uri).toBe('mongodb+srv://h.example.net/?w=1')
  })

  it('parses IPv6 hosts', () => {
    expect(ok('mongodb://[::1]:27019').config.hosts).toEqual([{ host: '::1', port: 27019 }])
    expect(ok('mongodb://[fe80::1]').config.hosts).toEqual([{ host: 'fe80::1', port: 27017 }])
  })

  it('accepts the scheme case-insensitively and trims spaces', () => {
    expect(ok('  MongoDB://h:1  ').config.hosts).toEqual([{ host: 'h', port: 1 }])
  })

  it('reports errors with codes', () => {
    expect(code('http://h')).toBe(URI_ERROR_CODES.invalidScheme)
    expect(code('h:27017')).toBe(URI_ERROR_CODES.invalidScheme)
    expect(code('mongodb://')).toBe(URI_ERROR_CODES.noHost)
    expect(code('mongodb:///db')).toBe(URI_ERROR_CODES.noHost)
    expect(code('mongodb://h:0')).toBe(URI_ERROR_CODES.invalidPort)
    expect(code('mongodb://h:65536')).toBe(URI_ERROR_CODES.invalidPort)
    expect(code('mongodb://h:abc')).toBe(URI_ERROR_CODES.invalidPort)
    expect(code('mongodb://a,,b')).toBe(URI_ERROR_CODES.invalidHost)
    expect(code('mongodb://[::1')).toBe(URI_ERROR_CODES.invalidHost)
    expect(code('mongodb+srv://h.example.net:27017')).toBe(URI_ERROR_CODES.srvHost)
    expect(code('mongodb+srv://a.example.net,b.example.net')).toBe(URI_ERROR_CODES.srvHost)
    expect(code('mongodb://u:%E0%A4%A@h')).toBe(URI_ERROR_CODES.invalidEncoding)
    expect(code('mongodb://h/?tls=maybe')).toBe(URI_ERROR_CODES.invalidOption)
    expect(code('mongodb://h/?tls=true&ssl=false')).toBe(URI_ERROR_CODES.invalidOption)
    expect(code('mongodb://h/?readPreference=fastest')).toBe(URI_ERROR_CODES.invalidOption)
    expect(code('mongodb://a,b/?directConnection=true')).toBe(URI_ERROR_CODES.invalidOption)
    expect(code('mongodb://u@h/?authMechanism=MONGODB-CR')).toBe(
      URI_ERROR_CODES.unsupportedAuthMechanism
    )
  })
})

describe('uri helpers', () => {
  it('strips credentials', () => {
    expect(stripUriCredentials('mongodb://u:p@h:1/db?x=1')).toBe('mongodb://h:1/db?x=1')
    expect(stripUriCredentials('mongodb+srv://u@c.example.net')).toBe('mongodb+srv://c.example.net')
    expect(stripUriCredentials('nope')).toBeNull()
  })

  it('detects a password', () => {
    expect(uriHasPassword('mongodb://u:p@h')).toBe(true)
    expect(uriHasPassword('mongodb://u@h')).toBe(false)
    expect(uriHasPassword('mongodb://h/?authSource=a:b@c')).toBe(false)
  })

  it('describes hosts and replica set', () => {
    expect(describeUri('mongodb://a:1,b/?replicaSet=rs1')).toEqual({
      srv: false,
      hosts: [
        { host: 'a', port: 1 },
        { host: 'b', port: 27017 }
      ],
      replicaSet: 'rs1'
    })
    expect(describeUri('mongodb+srv://c.example.net')?.srv).toBe(true)
    expect(describeUri('x')).toBeNull()
  })
})

describe('connection string options of saved uri connections', () => {
  it('keeps only the allowed options and maps TLS files into the settings', () => {
    const { config, secrets } = ok(
      'mongodb+srv://h.example.net/app?tlsCAFile=/etc/passwd&tlsCertificateKeyFile=/srv/key.pem&tlsCertificateKeyFilePassword=kp&tlsAllowInvalidHostnames=true&retryWrites=true&w=majority'
    )
    expect(config.uri).toBe('mongodb+srv://h.example.net/app?retryWrites=true&w=majority')
    expect(config.tls).toEqual({
      enabled: true,
      allowInvalidCertificates: false,
      allowInvalidHostnames: true,
      caFile: '/etc/passwd',
      certificateFile: '/srv/key.pem'
    })
    expect(secrets).toEqual({ tlsKeyPassphrase: 'kp' })
  })

  it('refuses options without a structured equivalent, naming them', () => {
    const result = parseConnectionUri(
      'mongodb+srv://h.example.net/?proxyHost=p&proxyPort=1080&tlsCRLFile=/etc/shadow'
    )
    expect(result).toEqual({
      ok: false,
      code: URI_ERROR_CODES.unsupportedOption,
      detail: 'proxyhost, proxyport, tlscrlfile'
    })
    // Same rule for strings that become direct or replica set connections.
    expect(code('mongodb://h/?proxyHost=p')).toBe(URI_ERROR_CODES.unsupportedOption)
  })

  it('ignores the options other clients add, taking their connection name', () => {
    const { config } = ok(
      'mongodb://localhost:27028/?retryWrites=true&loadBalanced=false' +
        '&serverSelectionTimeoutMS=5000&connectTimeoutMS=10000' +
        '&3t.uriVersion=3&3t.connection.name=Gigas'
    )
    expect(config.kind).toBe('direct')
    expect(config.hosts).toEqual([{ host: 'localhost', port: 27028 }])
    expect(config.name).toBe('Gigas')

    const srv = ok('mongodb+srv://c.example.net/app?w=majority&3t.uriVersion=3&3T.Extra=x')
    expect(srv.config.name).toBe('c.example.net')
    expect(srv.config.uri).toBe('mongodb+srv://c.example.net/app?w=majority')

    // A real unsupported option is still refused, without the ignored ones in the list.
    expect(parseConnectionUri('mongodb://h/?proxyHost=p&3t.uriVersion=3')).toEqual({
      ok: false,
      code: URI_ERROR_CODES.unsupportedOption,
      detail: 'proxyhost'
    })
    expect(
      liftUriOptions({
        kind: 'uri',
        uri: 'mongodb+srv://c.example.net/?3t.uriVersion=3',
        auth: { mechanism: 'none' },
        tls: { enabled: true, allowInvalidCertificates: false, allowInvalidHostnames: false },
        readPreference: 'primary'
      }).unsupported
    ).toEqual([])
  })

  it('lists the options a saved string must not carry', () => {
    expect(disallowedStoredUriOptions('mongodb://a,b/?w=1&retryWrites=true')).toEqual([])
    expect(
      disallowedStoredUriOptions('mongodb://a,b/?tls=true&authMechanism=PLAIN&proxyHost=x')
    ).toEqual(['tls', 'authmechanism', 'proxyhost'])
    expect(disallowedStoredUriOptions('http://x')).toBeNull()
  })

  it('storedUriOnly drops user info and every option outside the list', () => {
    expect(
      storedUriOnly(
        'mongodb://u@a,b/db?tlsCertificateKeyFilePassword=kp&authMechanismProperties=AWS_SESSION_TOKEN:t&w=1'
      )
    ).toBe('mongodb://a,b/db?w=1')
    expect(storedUriOnly('mongodb://a,b?tls=true')).toBe('mongodb://a,b')
  })
})

describe('effectiveAuth', () => {
  const uriConfig = (uri: string, auth: AuthConfig = { mechanism: 'none' }) => ({
    kind: 'uri' as const,
    uri,
    auth
  })

  it('takes the mechanism from the string when it names one', () => {
    const aws = effectiveAuth(uriConfig('mongodb://a,b/?authMechanism=MONGODB-AWS'))
    expect(aws).toEqual({ mechanism: 'MONGODB-AWS', aws: { source: 'environment' } })
    expect(usesAmbientIdentity(aws)).toBe(true)
    const oidc = effectiveAuth(
      uriConfig(
        'mongodb://a,b/?authMechanism=MONGODB-OIDC&authMechanismProperties=ENVIRONMENT:azure,TOKEN_RESOURCE:api://x'
      )
    )
    expect(usesAmbientIdentity(oidc)).toBe(true)
  })

  it('keeps the settings otherwise', () => {
    const auth: AuthConfig = { mechanism: 'SCRAM-SHA-256', username: 'bob' }
    expect(effectiveAuth(uriConfig('mongodb://a,b/?w=1', auth))).toBe(auth)
    expect(effectiveAuth({ kind: 'direct', auth })).toBe(auth)
  })
})

describe('liftUriOptions (connection strings saved before the allow list)', () => {
  const tls = { enabled: false, allowInvalidCertificates: false, allowInvalidHostnames: false }

  it('moves TLS, secrets and authentication out of the string', () => {
    const lifted = liftUriOptions({
      kind: 'uri',
      uri: 'mongodb://a,b/?tls=true&tlsAllowInvalidCertificates=true&tlsCAFile=/ca.pem&tlsCertificateKeyFilePassword=kp&authMechanism=MONGODB-AWS&proxyHost=p&w=1',
      auth: { mechanism: 'none' },
      tls
    })
    expect(lifted.config.uri).toBe('mongodb://a,b/?w=1')
    // TLS on/off follows the settings (the driver gave them precedence), checks off wins.
    expect(lifted.config.tls).toEqual({ ...tls, allowInvalidCertificates: true, caFile: '/ca.pem' })
    expect(lifted.config.auth).toEqual({ mechanism: 'MONGODB-AWS', aws: { source: 'environment' } })
    expect(lifted.secrets).toEqual({ tlsKeyPassphrase: 'kp' })
    expect(lifted.unsupported).toEqual(['proxyhost'])
  })

  it('keeps the structured authentication of older dialogs', () => {
    const lifted = liftUriOptions({
      kind: 'uri',
      uri: 'mongodb://a,b/app?authMechanism=MONGODB-AWS',
      auth: { mechanism: 'MONGODB-AWS', aws: { source: 'accessKey' }, username: 'AKID' },
      tls
    })
    expect(lifted.config.auth).toEqual({
      mechanism: 'MONGODB-AWS',
      aws: { source: 'accessKey' },
      username: 'AKID'
    })
    const scram = liftUriOptions({
      kind: 'uri',
      uri: 'mongodb://a,b/app?authMechanism=SCRAM-SHA-1',
      auth: { mechanism: 'DEFAULT', username: 'bob', authSource: 'admin' },
      tls
    })
    expect(scram.config.auth).toEqual({
      mechanism: 'SCRAM-SHA-1',
      username: 'bob',
      authSource: 'admin'
    })
    expect(scram.config.uri).toBe('mongodb://a,b/app')
  })

  it('leaves other kinds unchanged', () => {
    const config = { kind: 'direct' as const, auth: { mechanism: 'none' as const }, tls }
    expect(liftUriOptions(config).config).toBe(config)
  })
})
