import { describe, expect, it } from 'vitest'
import {
  URI_ERROR_CODES,
  describeUri,
  parseConnectionUri,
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
    expect(config.uri).toBe('mongodb://m1:27017,m2:27018/?tls=true')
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
    expect(code('mongodb://u@h/?authMechanism=MONGODB-X509')).toBe(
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
