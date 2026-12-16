import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newConnectionConfig } from '@shared/connections/defaults'
import type { ConnectionConfig } from '@shared/types/connection'
import { IpcRequestError } from '../../ipc/errors'
import { createConnectionOps } from '../../ipc/connections'
import { fakeEncryptor } from '../secrets/fake-encryptor'
import { createConnectionServices, type ConnectionServices } from '.'
import { ConnectionTransferService, hostKey, type TransferFilePolicy } from './connection-transfer'

const NOW = new Date('2026-12-16T10:00:00.000Z')
const UPLOAD = 'upload:11111111-2222-4333-8444-555555555555'

let dir: string
let services: ConnectionServices
let clock: number

function transfer(files: TransferFilePolicy = { mode: 'paths' }): ConnectionTransferService {
  const ops = createConnectionOps({ ...services, now: () => NOW })
  let n = 0
  return new ConnectionTransferService({
    store: services.store,
    secrets: services.secrets,
    save: ops.save,
    files,
    now: () => new Date(clock),
    newId: () => `preview-${++n}`
  })
}

async function saveConnection(
  patch: Partial<ConnectionConfig>,
  password?: string
): Promise<ConnectionConfig> {
  const config = { ...newConnectionConfig(patch.id ?? 'c1', NOW), name: 'Saved', ...patch }
  await services.secrets.apply(config.id, password ? { password } : {})
  await services.store.save(config)
  return config
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-transfer-'))
  services = await createConnectionServices(dir, fakeEncryptor())
  clock = NOW.getTime()
})

afterEach(async () => {
  await services.manager.closeAll()
  await rm(dir, { recursive: true, force: true })
})

describe('ConnectionTransferService.preview', () => {
  it('returns configurations and warnings, never secrets', async () => {
    const preview = await transfer().preview(
      '# Orders\nmongodb://alice:pw-123@orders.example.com:27018/?authSource=admin\nbogus',
      { fileName: 'list.txt' }
    )
    expect(preview).toMatchObject({
      previewId: 'preview-1',
      format: 'uriList',
      fileName: 'list.txt'
    })
    expect(preview.items).toHaveLength(1)
    expect(preview.items[0]?.config.name).toBe('Orders')
    expect(preview.items[0]?.warnings).toEqual([{ code: 'passwordIncluded' }])
    expect(preview.problems).toEqual([{ code: 'errors:uri.invalidScheme', line: 3 }])
    expect(JSON.stringify(preview)).not.toContain('pw-123')
  })

  it('finds duplicates by name and by hosts', async () => {
    await saveConnection({ id: 'a', name: 'Orders' })
    await saveConnection({
      id: 'b',
      name: 'Cluster',
      kind: 'replicaSet',
      hosts: [
        { host: 'db2.example.com', port: 27017 },
        { host: 'DB1.example.com', port: 27017 }
      ],
      replicaSetName: 'rs0'
    })
    const preview = await transfer().preview(
      [
        '# orders',
        'mongodb://elsewhere.example.com',
        'mongodb://db1.example.com,db2.example.com/?replicaSet=rs0',
        'mongodb://new.example.com'
      ].join('\n')
    )
    expect(preview.items.map((i) => i.duplicate)).toEqual([
      { connectionId: 'a', name: 'Orders', by: 'name' },
      { connectionId: 'b', name: 'Cluster', by: 'host' },
      undefined
    ])
  })

  it('maps parser errors to IPC errors', async () => {
    await expect(transfer().preview('{ nope')).rejects.toMatchObject({
      code: 'errors:transfer.invalidJson'
    })
  })

  it('desktop: drops upload refs; server: keeps only existing uploads', async () => {
    const file = JSON.stringify({
      format: 'mongrove-connections',
      version: 1,
      connections: [
        {
          ...newConnectionConfig('x', NOW),
          name: 'Files',
          tls: {
            enabled: true,
            allowInvalidCertificates: false,
            allowInvalidHostnames: false,
            caFile: UPLOAD,
            certificateFile: '/local/cert.pem',
            keyFile: '/local/key.pem'
          },
          ssh: {
            enabled: true,
            host: 'jump.example.com',
            port: 22,
            username: 'u',
            auth: 'privateKey',
            privateKeyFile: '/local/id_rsa'
          }
        }
      ]
    })
    const desktop = await transfer().preview(file)
    expect(desktop.items[0]?.config.tls).toMatchObject({
      certificateFile: '/local/cert.pem',
      keyFile: '/local/key.pem'
    })
    expect(desktop.items[0]?.config.tls.caFile).toBeUndefined()
    expect(desktop.items[0]?.warnings).toEqual([{ code: 'fileDropped', detail: 'tls.caFile' }])

    const server = await transfer({
      mode: 'uploads',
      exists: (ref) => Promise.resolve(ref === UPLOAD)
    }).preview(file)
    const item = server.items[0]
    expect(item?.config.tls.caFile).toBe(UPLOAD)
    expect(item?.config.tls.certificateFile).toBeUndefined()
    expect(item?.config.tls.keyFile).toBeUndefined()
    expect(item?.config.ssh.enabled).toBe(false)
    expect(item?.warnings).toEqual([
      { code: 'fileDropped', detail: 'tls.certificateFile' },
      { code: 'fileDropped', detail: 'tls.keyFile' },
      { code: 'fileDropped', detail: 'ssh.privateKeyFile' },
      { code: 'sshDisabled' }
    ])
  })
})

describe('ConnectionTransferService.apply', () => {
  it('imports, renames and replaces; secrets are stored encrypted', async () => {
    await saveConnection({ id: 'a', name: 'Orders', group: 'Kept' }, 'old-pw')
    const saved = services.store.require('a')
    await services.store.save({
      ...saved,
      appearance: { ...saved.appearance, environment: 'production', typedConfirmation: true },
      mcp: { level: 'read', databases: { mode: 'all', names: [] }, confirmWrites: true }
    })
    const service = transfer()
    const preview = await service.preview(
      [
        '# Orders',
        'mongodb://bob:new-pw@orders2.example.com/?authSource=admin',
        '# Orders',
        'mongodb://orders3.example.com',
        '# Fresh',
        'mongodb://carol:carol-pw@fresh.example.com',
        '# Skipped',
        'mongodb://skipped.example.com'
      ].join('\n')
    )
    const result = await service.apply({
      previewId: preview.previewId,
      items: [
        { index: 0, action: 'replace' },
        { index: 1, action: 'rename' },
        { index: 2, action: 'import' }
      ]
    })
    expect(result).toMatchObject({ imported: 2, replaced: 1, skipped: 1 })
    expect(result.connectionIds[0]).toBe('a')

    const replaced = services.store.require('a')
    expect(replaced.hosts).toEqual([{ host: 'orders2.example.com', port: 27017 }])
    expect(replaced.createdAt).toBe(NOW.toISOString())
    expect(replaced.mcp?.level).toBe('read')
    // A connection string carries no appearance: the protection and group stay.
    expect(replaced.group).toBe('Kept')
    expect(replaced.appearance).toMatchObject({
      environment: 'production',
      typedConfirmation: true
    })
    expect(services.secrets.get('a').password).toBe('new-pw')

    const names = services.store.list().map((c) => c.name)
    expect(names).toEqual(['Orders', 'Orders (2)', 'Fresh'])
    const fresh = services.store.list().find((c) => c.name === 'Fresh')
    expect(fresh?.mcp).toBeUndefined()
    expect(services.secrets.get(fresh?.id ?? '').password).toBe('carol-pw')

    // Nothing in plain text on disk.
    const onDisk =
      (await readFile(join(dir, 'connections.json'), 'utf8')) +
      (await readFile(join(dir, 'secrets.json'), 'utf8').catch(() => ''))
    expect(onDisk).not.toMatch(/new-pw|carol-pw/)
  })

  it('keeps stored secrets that the import does not bring', async () => {
    await saveConnection(
      { id: 'a', name: 'A', auth: { mechanism: 'DEFAULT', username: 'u' } },
      'kept'
    )
    const service = transfer()
    const preview = await service.preview('# A\nmongodb://u@other.example.com')
    await service.apply({ previewId: preview.previewId, items: [{ index: 0, action: 'replace' }] })
    expect(services.secrets.get('a').password).toBe('kept')
  })

  it('uses a preview once, for its owner, before it expires', async () => {
    const service = transfer()
    const first = await service.preview('mongodb://a.example.com', { owner: 'alice' })
    await expect(
      service.apply({ previewId: first.previewId, items: [] }, 'bob')
    ).rejects.toMatchObject({ code: 'errors:transfer.previewExpired' })
    await service.apply({ previewId: first.previewId, items: [] }, 'alice')
    await expect(
      service.apply({ previewId: first.previewId, items: [] }, 'alice')
    ).rejects.toBeInstanceOf(IpcRequestError)

    const second = await service.preview('mongodb://a.example.com')
    clock += 16 * 60 * 1000
    await expect(service.apply({ previewId: second.previewId, items: [] })).rejects.toMatchObject({
      code: 'errors:transfer.previewExpired'
    })
  })

  it('refuses out-of-range indexes and replacing a non-duplicate', async () => {
    const service = transfer()
    const preview = await service.preview('mongodb://a.example.com')
    await expect(
      service.apply({ previewId: preview.previewId, items: [{ index: 5, action: 'import' }] })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
    const again = await service.preview('mongodb://a.example.com')
    await expect(
      service.apply({ previewId: again.previewId, items: [{ index: 0, action: 'replace' }] })
    ).rejects.toMatchObject({ code: 'errors:ipc.invalidRequest' })
  })
})

describe('ConnectionTransferService.exportContent', () => {
  it('exports a Mongrove file without secrets', async () => {
    await saveConnection(
      { id: 'a', name: 'A', auth: { mechanism: 'DEFAULT', username: 'u' } },
      'pw-a'
    )
    await saveConnection({ id: 'b', name: 'B' })
    const out = transfer().exportContent(
      { connectionIds: ['a'], format: 'mongrove', includeCredentials: false },
      true
    )
    expect(out).toMatchObject({
      count: 1,
      fileName: 'mongrove-connections-2026-12-16.json',
      mimeType: 'application/json'
    })
    expect(out.content).not.toContain('pw-a')
    expect(out.content).not.toContain('"B"')
  })

  it('writes passwords into connection strings only with the opt-in, never in server mode', async () => {
    await saveConnection(
      { id: 'a', name: 'A', auth: { mechanism: 'DEFAULT', username: 'u' } },
      'pw-a'
    )
    const service = transfer()
    const plain = service.exportContent(
      { connectionIds: ['a'], format: 'uriList', includeCredentials: false },
      true
    )
    expect(plain.content).toBe(
      '# A\nmongodb://u@localhost:27017/?directConnection=true&authSource=admin\n'
    )
    const withPw = service.exportContent(
      { connectionIds: ['a'], format: 'uriList', includeCredentials: true },
      true
    )
    expect(withPw.content).toContain('u:pw-a@localhost')
    expect(() =>
      service.exportContent(
        { connectionIds: ['a'], format: 'uriList', includeCredentials: true },
        false
      )
    ).toThrow(expect.objectContaining({ code: 'errors:transfer.credentialsNotAllowed' }) as Error)
    expect(() =>
      service.exportContent(
        { connectionIds: ['a'], format: 'mongrove', includeCredentials: true },
        true
      )
    ).toThrow(IpcRequestError)
  })

  it('refuses unknown connections', () => {
    expect(() =>
      transfer().exportContent(
        { connectionIds: ['missing'], format: 'mongrove', includeCredentials: false },
        true
      )
    ).toThrow(expect.objectContaining({ code: 'errors:connection.notFound' }) as Error)
  })
})

describe('hostKey', () => {
  it('ignores host order, case and URI credentials', () => {
    const base = newConnectionConfig('x', NOW)
    expect(hostKey({ ...base, kind: 'uri', uri: 'mongodb+srv://u@Cluster.example.com/' })).toBe(
      hostKey({ ...base, kind: 'uri', uri: 'mongodb+srv://cluster.example.com' })
    )
  })
})
