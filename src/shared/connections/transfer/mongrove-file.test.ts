import { describe, expect, it } from 'vitest'
import { newConnectionConfig } from '../defaults'
import type { ConnectionConfig } from '../../types/connection'
import { TRANSFER_ERROR_CODES, TransferError } from './common'
import { buildMongroveFile, parseMongroveFile } from './mongrove-file'

const NOW = new Date('2026-12-16T10:00:00.000Z')

function sample(): ConnectionConfig[] {
  const a: ConnectionConfig = {
    ...newConnectionConfig('id-a', NOW),
    name: 'Orders Prod',
    group: 'Production',
    kind: 'replicaSet',
    hosts: [
      { host: 'db1.example.com', port: 27017 },
      { host: 'db2.example.com', port: 27017 }
    ],
    replicaSetName: 'rs0',
    auth: { mechanism: 'SCRAM-SHA-256', username: 'monitoring', authSource: 'admin' },
    tls: {
      enabled: true,
      caFile: '/certs/ca.pem',
      certificateFile: '/certs/client.pem',
      keyFile: '/certs/client.key',
      allowInvalidCertificates: false,
      allowInvalidHostnames: true
    },
    readPreference: 'secondaryPreferred',
    maxTimeMS: 5000,
    lastConnectedAt: NOW.toISOString(),
    mcp: { level: 'readwrite', databases: { mode: 'all', names: [] }, confirmWrites: true }
  }
  a.appearance = {
    ...a.appearance,
    environment: 'production',
    color: '#c0392b',
    workspaceColor: { style: 'tint', strength: 12 },
    warningBar: { enabled: true, title: 'PRODUCTION', message: '{connection}' },
    readOnlyByDefault: true,
    typedConfirmation: true
  }
  const b: ConnectionConfig = {
    ...newConnectionConfig('id-b', NOW),
    name: 'Staging',
    ssh: {
      enabled: true,
      host: 'bastion.example.com',
      port: 2222,
      username: 'deploy',
      auth: 'privateKey',
      privateKeyFile: '/home/me/.ssh/id_ed25519'
    }
  }
  return [a, b]
}

describe('Mongrove connections file', () => {
  it('round-trips every setting except ids, dates and MCP settings', () => {
    const text = buildMongroveFile(sample(), NOW)
    const file = JSON.parse(text) as Record<string, unknown>
    expect(file['format']).toBe('mongrove-connections')
    expect(file['version']).toBe(1)
    expect(file['exportedAt']).toBe(NOW.toISOString())
    expect(text).not.toMatch(/"id"|createdAt|lastConnectedAt|"mcp"/)

    const parsed = parseMongroveFile(file)
    expect(parsed.problems).toEqual([])
    const [a, b] = sample().map((c) => {
      const copy: Partial<ConnectionConfig> = { ...c }
      delete copy.id
      delete copy.createdAt
      delete copy.lastConnectedAt
      delete copy.mcp
      return copy
    })
    expect(parsed.entries.map((e) => e.config)).toEqual([a, b])
    expect(parsed.entries[0]?.warnings).toEqual([{ code: 'passwordMissing' }])
    expect(parsed.entries[1]?.warnings).toEqual([])
  })

  it('never contains or reads secrets', () => {
    const file = JSON.parse(buildMongroveFile(sample(), NOW)) as {
      connections: Record<string, unknown>[]
    }
    const entry = file.connections[0] as Record<string, unknown>
    entry['password'] = 'hunter2'
    ;(entry['auth'] as Record<string, unknown>)['password'] = 'hunter2'
    const parsed = parseMongroveFile(file)
    expect(parsed.entries[0]?.secrets).toEqual({})
    expect(JSON.stringify(parsed.entries)).not.toContain('hunter2')
  })

  it('reports invalid entries and keeps the others', () => {
    const file = JSON.parse(buildMongroveFile(sample(), NOW)) as {
      connections: Record<string, unknown>[]
    }
    file.connections.push({ name: 'Broken', kind: 'direct', hosts: [] })
    const parsed = parseMongroveFile(file)
    expect(parsed.entries).toHaveLength(2)
    expect(parsed.problems).toEqual([
      { code: TRANSFER_ERROR_CODES.invalidEntry, entry: 3, detail: 'auth' }
    ])
  })

  it('refuses newer versions and other JSON', () => {
    expect(() =>
      parseMongroveFile({ format: 'mongrove-connections', version: 2, connections: [] })
    ).toThrow(TransferError)
    expect(() => parseMongroveFile({ connections: [] })).toThrow(TransferError)
  })
})

describe('parseMongroveFile: connection strings of older files', () => {
  const file = (uri: string): unknown => ({
    format: 'mongrove-connections',
    version: 1,
    exportedAt: NOW.toISOString(),
    connections: [
      {
        ...newConnectionConfig('x', NOW),
        name: 'Old',
        kind: 'uri',
        hosts: [],
        uri
      }
    ]
  })

  it('moves TLS options to the settings and never reads secrets from the string', () => {
    const parsed = parseMongroveFile(
      file('mongodb+srv://h.example.com/?tlsCAFile=%2Fca.pem&tlsCertificateKeyFilePassword=kp&w=1')
    )
    const entry = parsed.entries[0]
    expect(entry?.config.uri).toBe('mongodb+srv://h.example.com/?w=1')
    expect(entry?.config.tls.caFile).toBe('/ca.pem')
    expect(entry?.secrets).toEqual({})
    expect(JSON.stringify(parsed)).not.toContain('kp')
  })

  it('refuses entries with unsupported options', () => {
    const parsed = parseMongroveFile(file('mongodb+srv://h.example.com/?proxyHost=p'))
    expect(parsed.entries).toEqual([])
    expect(parsed.problems).toEqual([
      { code: TRANSFER_ERROR_CODES.invalidEntry, entry: 1, detail: 'uri' }
    ])
  })
})
