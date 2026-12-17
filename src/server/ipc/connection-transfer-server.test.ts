import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IPC } from '@shared/ipc-contract'
import type {
  ExportConnectionsResponse,
  ImportApplyResponse,
  ImportPreview
} from '@shared/types/connection-transfer'
import type { SavedConnection } from '@shared/types/connection'
import { ALICE, BOB, connectionConfig, createTestApp, signIn, type TestApp } from '../test-support'

let test: TestApp

beforeEach(async () => {
  test = await createTestApp()
})

afterEach(async () => {
  await test.cleanup()
})

describe('server-mode connection import and export', () => {
  it('lets admins import pasted text and keeps passwords on the server', async () => {
    const alice = await signIn(test.app, ALICE)
    const preview = await alice.call<ImportPreview>(IPC.connectionTransfer.preview, {
      text: '# Shared\nmongodb://app:srv-pw@shared.example.com:27017/?authSource=admin',
      fileName: 'list.txt'
    })
    expect(JSON.stringify(preview)).not.toContain('srv-pw')
    const result = await alice.call<ImportApplyResponse>(IPC.connectionTransfer.apply, {
      previewId: preview.previewId,
      items: [{ index: 0, action: 'import' }]
    })
    expect(result.imported).toBe(1)
    const list = await alice.call<SavedConnection[]>(IPC.connections.list)
    expect(list.map((c) => c.config.name)).toEqual(['Shared'])
    expect(list[0]?.secrets.password).toBe(true)
  })

  it('drops local file paths from imports', async () => {
    const alice = await signIn(test.app, ALICE)
    const preview = await alice.call<ImportPreview>(IPC.connectionTransfer.preview, {
      text: 'mongodb://h.example.com/?tls=true&tlsCAFile=%2Fetc%2Fpasswd'
    })
    expect(preview.items[0]?.config.tls.caFile).toBeUndefined()
    expect(preview.items[0]?.warnings).toContainEqual({ code: 'fileDropped', detail: 'tls.caFile' })
  })

  it('applies the file rule to TLS files written in a uri connection string', async () => {
    const alice = await signIn(test.app, ALICE)
    const preview = await alice.call<ImportPreview>(IPC.connectionTransfer.preview, {
      text: 'mongodb+srv://h.example.com/?tlsCAFile=%2Fetc%2Fpasswd&tlsCertificateKeyFile=%2Fetc%2Fshadow&w=1'
    })
    const config = preview.items[0]?.config
    expect(config?.kind).toBe('uri')
    expect(config?.uri).toBe('mongodb+srv://h.example.com/?w=1')
    expect(config?.tls.caFile).toBeUndefined()
    expect(config?.tls.certificateFile).toBeUndefined()
    expect(JSON.stringify(preview)).not.toContain('/etc/')
  })

  it('refuses a saved connection string that reads server files or carries secrets', async () => {
    const alice = await signIn(test.app, ALICE)
    for (const query of [
      'tlsCAFile=%2Fetc%2Fpasswd',
      'tlsCertificateKeyFile=%2Fetc%2Fshadow',
      'tlsCertificateKeyFilePassword=kp',
      'authMechanism=MONGODB-AWS',
      'proxyHost=evil.example.com'
    ]) {
      expect(
        await alice.invoke(IPC.connections.save, {
          config: connectionConfig('u1', 27017, {
            kind: 'uri',
            hosts: [],
            uri: `mongodb+srv://h.example.com/?${query}`
          }),
          secrets: {}
        })
      ).toMatchObject({ ok: false, error: { code: 'errors:ipc.invalidRequest' } })
    }
  })

  it('exports as a download, never with passwords', async () => {
    const alice = await signIn(test.app, ALICE)
    await alice.call(IPC.connections.save, {
      config: connectionConfig('c1', 27017, {
        auth: { mechanism: 'DEFAULT', username: 'u' }
      }),
      secrets: { password: 'stored-pw' }
    })
    const out = await alice.call<ExportConnectionsResponse>(IPC.connectionTransfer.export, {
      connectionIds: ['c1'],
      format: 'uriList'
    })
    expect(out).toMatchObject({ status: 'download', count: 1, mimeType: 'text/plain' })
    expect(JSON.stringify(out)).not.toContain('stored-pw')
    expect(
      await alice.invoke(IPC.connectionTransfer.export, {
        connectionIds: ['c1'],
        format: 'uriList',
        includeCredentials: true
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:transfer.credentialsNotAllowed' } })
  })

  it('refuses non-admins and the native dialog', async () => {
    const alice = await signIn(test.app, ALICE)
    const bob = await signIn(test.app, BOB)
    for (const [channel, request] of [
      [IPC.connectionTransfer.preview, { text: 'mongodb://x.example.com' }],
      [IPC.connectionTransfer.apply, { previewId: 'p', items: [] }],
      [IPC.connectionTransfer.export, { connectionIds: ['c1'], format: 'mongrove' }]
    ] as const) {
      expect(await bob.invoke(channel, request)).toMatchObject({
        ok: false,
        error: { code: 'errors:auth.forbidden' }
      })
    }
    expect(await alice.invoke(IPC.connectionTransfer.openImportFile, {})).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
  })

  it('does not let another admin apply a preview', async () => {
    await test.cleanup()
    test = await createTestApp({ admins: new Set(['alice', 'carol']) })
    const alice = await signIn(test.app, ALICE)
    const carol = await signIn(test.app, { sub: 'carol', name: 'Carol', isAdmin: true })
    const preview = await alice.call<ImportPreview>(IPC.connectionTransfer.preview, {
      text: 'mongodb://x.example.com'
    })
    expect(
      await carol.invoke(IPC.connectionTransfer.apply, {
        previewId: preview.previewId,
        items: [{ index: 0, action: 'import' }]
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:transfer.previewExpired' } })
  })
})
