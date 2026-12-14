import { describe, expect, it } from 'vitest'
import { CONNECTION_COLORS, type ConnectionConfig } from '../types/connection'
import { contrastRatio, readableTextColor } from './color'
import { newConnectionConfig } from './defaults'
import { formatHostPort } from './hosts'
import { connectionHostSummary, connectionLabelParts } from './label'
import { renderWarningText } from './warning-text'

const NOW = new Date('2026-01-02T03:04:05.000Z')

function config(patch: Partial<ConnectionConfig>): ConnectionConfig {
  return { ...newConnectionConfig('c1', NOW), name: 'Prod', ...patch }
}

describe('newConnectionConfig', () => {
  it('returns the documented defaults', () => {
    expect(newConnectionConfig('id-1', NOW)).toEqual({
      id: 'id-1',
      name: '',
      kind: 'direct',
      hosts: [{ host: 'localhost', port: 27017 }],
      auth: { mechanism: 'none' },
      tls: { enabled: false, allowInvalidCertificates: false, allowInvalidHostnames: false },
      ssh: { enabled: false, host: '', port: 22, username: '', auth: 'password' },
      readPreference: 'primary',
      appearance: {
        environment: 'none',
        color: null,
        workspaceColor: { style: 'none', strength: 12 },
        warningBar: { enabled: false, title: '', message: '' },
        warningBarColor: 'environment',
        readOnlyByDefault: false,
        typedConfirmation: false
      },
      createdAt: '2026-01-02T03:04:05.000Z'
    })
  })

  it('returns independent objects', () => {
    const a = newConnectionConfig('a', NOW)
    a.hosts[0]!.port = 1
    expect(newConnectionConfig('b', NOW).hosts[0]!.port).toBe(27017)
  })
})

describe('connectionLabelParts / connectionHostSummary', () => {
  it('direct', () => {
    const c = config({ hosts: [{ host: '10.0.0.11', port: 27017 }] })
    expect(connectionLabelParts(c)).toEqual({
      name: 'Prod',
      address: '10.0.0.11:27017',
      tag: { key: 'direct' }
    })
    expect(connectionHostSummary(c)).toBe('10.0.0.11:27017')
  })

  it('replica set', () => {
    const c = config({ kind: 'replicaSet', replicaSetName: 'rs0', hosts: [{ host: 'a', port: 1 }] })
    expect(connectionLabelParts(c)).toEqual({
      name: 'Prod',
      address: '',
      tag: { key: 'replicaSet', replicaSet: 'rs0' }
    })
    expect(connectionHostSummary(c)).toBe('rs0')
  })

  it('srv uri', () => {
    const c = config({ kind: 'uri', hosts: [], uri: 'mongodb+srv://cluster0.example.net/db' })
    expect(connectionLabelParts(c)).toEqual({
      name: 'Prod',
      address: 'cluster0.example.net',
      tag: { key: 'srv' }
    })
    expect(connectionHostSummary(c)).toBe('cluster0.example.net')
  })

  it('mongodb:// uri', () => {
    const plain = config({ kind: 'uri', hosts: [], uri: 'mongodb://m1:27018,m2/' })
    expect(connectionLabelParts(plain).address).toBe('m1:27018')
    expect(connectionLabelParts(plain).tag).toEqual({ key: 'direct' })
    expect(connectionHostSummary(plain)).toBe('m1:27018')
    const rs = config({ kind: 'uri', hosts: [], uri: 'mongodb://m1/?replicaSet=r' })
    expect(connectionLabelParts(rs).tag).toEqual({ key: 'replicaSet', replicaSet: 'r' })
  })

  it('never includes the SSH host', () => {
    const c = config({
      ssh: { enabled: true, host: 'bastion', port: 22, username: 'u', auth: 'password' }
    })
    expect(JSON.stringify(connectionLabelParts(c))).not.toContain('bastion')
    expect(connectionHostSummary(c)).not.toContain('bastion')
  })

  it('formats IPv6', () => {
    expect(formatHostPort({ host: '::1', port: 1 })).toBe('[::1]:1')
  })
})

describe('renderWarningText', () => {
  it('substitutes known variables', () => {
    expect(
      renderWarningText('{connection} on {host}/{database} as {user} ({mode})', {
        connection: 'Prod',
        host: 'h:1',
        database: 'sales',
        user: 'bob',
        mode: 'read-only'
      })
    ).toBe('Prod on h:1/sales as bob (read-only)')
  })

  it('leaves unknown variables and variables without value as written', () => {
    expect(renderWarningText('{foo} {connection} {database} {}', { connection: 'X' })).toBe(
      '{foo} X {database} {}'
    )
  })

  it('substitutes every occurrence and does not re-substitute values', () => {
    expect(renderWarningText('{user}{user}', { user: '{host}' })).toBe('{host}{host}')
  })
})

describe('colour helpers', () => {
  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
  })

  it('chooses the readable text colour', () => {
    expect(readableTextColor('#ffffff')).toBe('#000000')
    expect(readableTextColor('#000000')).toBe('#ffffff')
    expect(readableTextColor('#b7950b')).toBe('#000000')
    expect(readableTextColor('#8e44ad')).toBe('#ffffff')
  })

  it('gives at least 4.5:1 on every palette colour', () => {
    for (const color of CONNECTION_COLORS) {
      expect(contrastRatio(color, readableTextColor(color)), color).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('rejects invalid colours', () => {
    expect(() => contrastRatio('red', '#fff')).toThrow()
  })
})
