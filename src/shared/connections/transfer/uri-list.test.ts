import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '../defaults'
import type { ConnectionConfig } from '../../types/connection'
import { TRANSFER_ERROR_CODES, TransferError } from './common'
import { parseImportText } from './detect'
import { buildConnectionUri, buildUriList, parseUriList } from './uri-list'

function config(patch: Partial<ConnectionConfig>): ConnectionConfig {
  return { ...newConnectionConfig('c1', new Date('2026-01-01T00:00:00Z')), name: 'C', ...patch }
}

describe('parseUriList', () => {
  it('reads direct, replica set, mongos and SRV connection strings', () => {
    const text = [
      'mongodb://localhost:27017',
      'mongodb://db1.example.com:27017,db2.example.com:27018/?replicaSet=rs0&readPreference=secondaryPreferred',
      'mongodb://router1.example.com,router2.example.com/',
      'mongodb+srv://cluster0.example.com/?retryWrites=true&w=majority'
    ].join('\n')
    const { format, entries, problems } = parseUriList(text)
    expect(format).toBe('uriList')
    expect(problems).toEqual([])
    expect(entries.map((e) => e.config.kind)).toEqual(['direct', 'replicaSet', 'uri', 'uri'])
    expect(entries[0]?.config.hosts).toEqual([{ host: 'localhost', port: 27017 }])
    expect(entries[1]?.config.replicaSetName).toBe('rs0')
    expect(entries[1]?.config.readPreference).toBe('secondaryPreferred')
    expect(entries[1]?.config.hosts).toHaveLength(2)
    expect(entries[3]?.config.uri).toBe(
      'mongodb+srv://cluster0.example.com/?retryWrites=true&w=majority'
    )
    expect(entries[3]?.config.tls.enabled).toBe(true)
    expect(entries[3]?.warnings).toEqual([])
  })

  it('names connections from a preceding comment or a name prefix', () => {
    const text = [
      '# Orders',
      'mongodb://orders.example.com',
      '',
      'Billing = mongodb://billing.example.com:27019',
      '# just a note',
      '',
      'mongodb://other.example.com'
    ].join('\r\n')
    const names = parseUriList(text).entries.map((e) => e.config.name)
    expect(names).toEqual(['Orders', 'Billing', 'other.example.com'])
  })

  it('reports invalid lines with their number and keeps the valid ones', () => {
    const text = [
      'mongodb://good.example.com',
      'http://not-mongo.example.com',
      'mongodb://bad.example.com:99999',
      'not a uri at all',
      'mongodb://user@host.example.com/?authMechanism=MONGODB-CR'
    ].join('\n')
    const { entries, problems } = parseUriList(text)
    expect(entries).toHaveLength(1)
    expect(problems).toEqual([
      { code: 'errors:uri.invalidScheme', line: 2 },
      { code: 'errors:uri.invalidPort', line: 3 },
      { code: 'errors:uri.invalidScheme', line: 4 },
      { code: 'errors:uri.unsupportedAuthMechanism', line: 5 }
    ])
  })

  it('keeps passwords as secrets, never in the configuration', () => {
    const { entries } = parseUriList(
      'mongodb://alice:s3cr%40t@db.example.com/?authSource=admin&tls=true&tlsCertificateKeyFilePassword=kp'
    )
    const entry = entries[0]
    expect(entry?.secrets).toEqual({ password: 's3cr@t', tlsKeyPassphrase: 'kp' })
    expect(JSON.stringify(entry?.config)).not.toContain('s3cr')
    expect(entry?.config.auth).toEqual({
      mechanism: 'DEFAULT',
      username: 'alice',
      authSource: 'admin'
    })
    expect(entry?.warnings).toEqual([{ code: 'passwordIncluded' }])
  })

  it('warns about a missing password and about options a direct connection drops', () => {
    const { entries } = parseUriList(
      'mongodb://bob@db.example.com/?appName=x&retryWrites=false&authSource=app'
    )
    expect(entries[0]?.warnings).toEqual([
      { code: 'unsupportedOption', detail: 'appName, retryWrites' },
      { code: 'passwordMissing' }
    ])
  })
})

describe('buildConnectionUri', () => {
  it('writes direct, replica set and URI connections without passwords by default', () => {
    expect(buildConnectionUri(config({}))).toBe('mongodb://localhost:27017/?directConnection=true')
    expect(
      buildConnectionUri(
        config({
          kind: 'replicaSet',
          hosts: [
            { host: 'db1.example.com', port: 27017 },
            { host: 'db2.example.com', port: 27017 }
          ],
          replicaSetName: 'rs0',
          readPreference: 'nearest',
          auth: { mechanism: 'SCRAM-SHA-256', username: 'app user', authSource: 'app' },
          tls: {
            enabled: true,
            allowInvalidCertificates: false,
            allowInvalidHostnames: true,
            caFile: '/etc/ssl/ca.pem'
          }
        })
      )
    ).toBe(
      'mongodb://app%20user@db1.example.com:27017,db2.example.com:27017/?replicaSet=rs0&authSource=app&authMechanism=SCRAM-SHA-256&tls=true&tlsAllowInvalidHostnames=true&tlsCAFile=%2Fetc%2Fssl%2Fca.pem&readPreference=nearest'
    )
    expect(
      buildConnectionUri(
        config({
          kind: 'uri',
          hosts: [],
          uri: 'mongodb+srv://cluster0.example.com/?authSource=admin',
          auth: { mechanism: 'DEFAULT', username: 'u', authSource: 'other' },
          tls: { enabled: true, allowInvalidCertificates: false, allowInvalidHostnames: false }
        })
      )
    ).toBe('mongodb+srv://u@cluster0.example.com/?authSource=admin')
  })

  it('writes the password only when given, and never upload refs', () => {
    const c = config({
      auth: { mechanism: 'DEFAULT', username: 'u' },
      tls: {
        enabled: true,
        allowInvalidCertificates: false,
        allowInvalidHostnames: false,
        certificateFile: 'upload:00000000-0000-0000-0000-000000000000'
      }
    })
    expect(buildConnectionUri(c)).toBe(
      'mongodb://u@localhost:27017/?directConnection=true&authSource=admin&tls=true'
    )
    expect(buildConnectionUri(c, { password: 'p@ss:w/rd' })).toContain(
      'u:p%40ss%3Aw%2Frd@localhost'
    )
  })

  it('round-trips through the parser', () => {
    const original = config({
      name: 'Orders',
      kind: 'replicaSet',
      hosts: [{ host: 'db1.example.com', port: 27018 }],
      replicaSetName: 'rs1',
      auth: { mechanism: 'SCRAM-SHA-1', username: 'ops', authSource: 'admin' },
      readPreference: 'secondary'
    })
    const text = buildUriList([original])
    expect(text).toMatch(/^# Orders\n/)
    const parsed = parseUriList(text).entries[0]?.config
    expect(parsed).toMatchObject({
      name: 'Orders',
      kind: 'replicaSet',
      hosts: original.hosts,
      replicaSetName: 'rs1',
      auth: original.auth,
      readPreference: 'secondary'
    })
  })

  it('never contains a secret unless a password is passed', () => {
    const c = config({ auth: { mechanism: 'DEFAULT', username: 'u' } })
    expect(buildUriList([c])).not.toContain(':secret')
    expect(buildUriList([c], () => ({ password: 'secret' }))).toContain('u:secret@')
  })
})

describe('parseImportText', () => {
  it('detects the format', () => {
    expect(parseImportText('mongodb://localhost').format).toBe('uriList')
    expect(
      parseImportText('{"format":"mongrove-connections","version":1,"connections":[]}').format
    ).toBe('mongrove')
    expect(parseImportText('[{"connectionName":"a","serverName":"localhost"}]').format).toBe(
      'studio3t'
    )
  })

  it('refuses invalid JSON and oversized input', () => {
    expect(() => parseImportText('{ nope')).toThrow(TransferError)
    try {
      parseImportText('x'.repeat(1024 * 1024 + 1))
    } catch (error) {
      expect((error as TransferError).code).toBe(TRANSFER_ERROR_CODES.tooLarge)
    }
    expect(() => parseImportText('x'.repeat(1024 * 1024 + 1))).toThrow(TransferError)
  })

  it('refuses more than 500 connections', () => {
    const text = Array.from({ length: 501 }, (_, i) => `mongodb://h${i}.example.com`).join('\n')
    expect(() => parseImportText(text)).toThrow(TransferError)
  })
})

describe('parseUriList: connection string options', () => {
  it('refuses strings with unsupported options and names them', () => {
    const { entries, problems } = parseUriList(
      'mongodb+srv://h.example.com/?proxyHost=p&tlsCRLFile=%2Fetc%2Fshadow\nmongodb+srv://ok.example.com/?w=1'
    )
    expect(entries).toHaveLength(1)
    expect(problems).toEqual([
      { code: 'errors:uri.unsupportedOption', line: 1, detail: 'proxyhost, tlscrlfile' }
    ])
  })

  it('keeps no secret or TLS option in a stored uri', () => {
    const { entries } = parseUriList(
      'mongodb+srv://h.example.com/?tlsAllowInvalidCertificates=true&tlsCertificateKeyFilePassword=kp&w=1'
    )
    const entry = entries[0]
    expect(entry?.config.uri).toBe('mongodb+srv://h.example.com/?w=1')
    expect(entry?.config.tls.allowInvalidCertificates).toBe(true)
    expect(entry?.secrets).toEqual({ tlsKeyPassphrase: 'kp' })
  })
})
