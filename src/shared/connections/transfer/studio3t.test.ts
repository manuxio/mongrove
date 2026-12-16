/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import { parseImportText } from './detect'
import { parseStudio3t } from './studio3t'

// Loaded through Vite (not node:fs or a JSON import) so this file type-checks everywhere.
const fixtures = import.meta.glob<unknown>('./fixtures/*.json', { eager: true, import: 'default' })
const flat = fixtures['./fixtures/studio3t-flat.json']
const nested = fixtures['./fixtures/studio3t-nested.json']

/** Fixtures written for these tests (the real format is not documented). */
describe('parseStudio3t', () => {
  it('reads flat entries: direct, replica set with TLS, SSH with a key, unsupported auth', () => {
    const { format, entries, problems } = parseStudio3t(flat)
    expect(format).toBe('studio3t')
    expect(entries.map((e) => e.config.name)).toEqual([
      'Local dev',
      'Orders cluster',
      'Behind bastion',
      'Certificate login'
    ])
    expect(problems).toEqual([{ code: 'errors:uri.noHost', entry: 5 }])

    const [local, orders, bastion, x509] = entries
    expect(local?.config).toMatchObject({
      kind: 'direct',
      hosts: [{ host: 'localhost', port: 27017 }],
      auth: { mechanism: 'SCRAM-SHA-256', username: 'dev', authSource: 'admin' },
      tls: { enabled: false }
    })
    expect(local?.warnings).toEqual([{ code: 'passwordMissing' }])

    expect(orders?.config).toMatchObject({
      kind: 'replicaSet',
      replicaSetName: 'rs0',
      hosts: [
        { host: 'db1.example.com', port: 27017 },
        { host: 'db2.example.com', port: 27018 },
        { host: 'db3.example.com', port: 27019 }
      ],
      auth: { mechanism: 'DEFAULT', username: 'orders_app', authSource: 'orders' },
      tls: {
        enabled: true,
        caFile: '/home/user/certs/ca.pem',
        certificateFile: '/home/user/certs/client.pem',
        allowInvalidHostnames: true,
        allowInvalidCertificates: false
      },
      readPreference: 'secondaryPreferred'
    })
    expect(orders?.warnings).toEqual([
      { code: 'tlsPassphraseMissing' },
      { code: 'passwordMissing' }
    ])

    expect(bastion?.config).toMatchObject({
      kind: 'direct',
      hosts: [{ host: 'mongo.internal.example.com', port: 27017 }],
      auth: { mechanism: 'none' },
      ssh: {
        enabled: true,
        host: 'bastion.example.com',
        port: 2222,
        username: 'deploy',
        auth: 'privateKey',
        privateKeyFile: '/home/user/.ssh/id_ed25519'
      }
    })
    expect(bastion?.warnings).toEqual([{ code: 'sshPassphraseMissing' }])

    expect(x509?.config.auth).toEqual({ mechanism: 'none' })
    expect(x509?.config.tls.enabled).toBe(true)
    expect(x509?.warnings).toEqual([{ code: 'unsupportedAuth', detail: 'X509' }])
  })

  it('reads nested sections, folders, connection strings, SRV and mongos lists', () => {
    const { entries, problems } = parseStudio3t(nested)
    expect(problems).toEqual([])
    const [billing, atlas, srv, shards] = entries
    expect(billing?.config).toMatchObject({
      name: 'Billing',
      group: 'Production',
      kind: 'direct',
      hosts: [{ host: 'billing.example.com', port: 27020 }],
      auth: { mechanism: 'SCRAM-SHA-1', username: 'billing', authSource: 'billing' },
      tls: { enabled: true, allowInvalidCertificates: true },
      ssh: { enabled: true, host: 'jump.example.com', port: 22, username: 'ops', auth: 'password' }
    })
    expect(billing?.warnings).toEqual([{ code: 'passwordMissing' }, { code: 'sshPasswordMissing' }])

    expect(atlas?.config).toMatchObject({
      name: 'Atlas',
      kind: 'uri',
      uri: 'mongodb+srv://cluster0.example.com/?retryWrites=true&w=majority',
      auth: { mechanism: 'DEFAULT', username: 'atlas_user' }
    })
    expect(atlas?.secrets).toEqual({})
    expect(atlas?.warnings).toEqual([{ code: 'passwordMissing' }])

    expect(srv?.config).toMatchObject({
      kind: 'uri',
      uri: 'mongodb+srv://cluster1.example.com/',
      tls: { enabled: true },
      readPreference: 'primary'
    })
    expect(srv?.warnings).toEqual([
      { code: 'unsupportedOption', detail: 'readPreference=most-recent' }
    ])

    expect(shards?.config).toMatchObject({
      kind: 'uri',
      uri: 'mongodb://router1.example.com:27017,router2.example.com:27017/',
      tls: { enabled: true }
    })
  })

  it('never imports any password, passphrase or encrypted secret', () => {
    for (const fixture of [flat, nested]) {
      const { entries } = parseStudio3t(fixture)
      const text = JSON.stringify(entries)
      expect(text).not.toMatch(/ENC\(|not-imported/)
      for (const entry of entries) expect(entry.secrets).toEqual({})
    }
  })

  it('is detected automatically and tolerates odd shapes', () => {
    expect(parseImportText(JSON.stringify(flat)).format).toBe('studio3t')
    expect(parseStudio3t({}).entries).toEqual([])
    expect(parseStudio3t([1, 'x', null, { foo: { bar: [] } }]).entries).toEqual([])
    const single = parseStudio3t({ NAME: 'Upper', SERVER_NAME: 'upper.example.com', PORT: '27100' })
    expect(single.entries[0]?.config).toMatchObject({
      name: 'Upper',
      hosts: [{ host: 'upper.example.com', port: 27100 }]
    })
  })
})
