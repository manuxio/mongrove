import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { newConnectionConfig } from '@shared/connections/defaults'
import {
  IPC,
  type EventChannel,
  type InvokeChannel,
  type InvokeRequest,
  type InvokeResponse
} from '@shared/ipc-contract'
import type { ConnectionConfig } from '@shared/types/connection'
import { IPC_ERROR_CODES } from '@shared/types/ipc'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createConnectionServices, type ConnectionServices } from '../services/connections'
import { fakeEncryptor } from '../services/secrets/fake-encryptor'
import { registerConnectionsIpc } from './connections'
import { registerDialogIpc, fileFilters } from './dialog'
import { IpcRequestError } from './errors'
import type { InvokeHandler, IpcRegistrar, RequestValidator } from './handler'

type AnyHandler = (request: unknown) => unknown

/** Fake registrar: calls validator + handler like `createInvokeListener` does. */
function fakeRegistrar(): IpcRegistrar & {
  call<C extends InvokeChannel>(channel: C, raw: unknown): Promise<InvokeResponse<C>>
} {
  const handlers = new Map<string, { handler: AnyHandler; validate: (raw: unknown) => unknown }>()
  return {
    handle<C extends InvokeChannel>(
      channel: C,
      handler: InvokeHandler<C>,
      validate: RequestValidator<C>
    ) {
      handlers.set(channel, {
        handler: (request) =>
          handler(request as InvokeRequest<C>, { senderFrame: { url: 'file:///x' } }),
        validate
      })
    },
    async call<C extends InvokeChannel>(channel: C, raw: unknown) {
      const entry = handlers.get(channel)
      if (!entry) throw new Error(`no handler for ${channel}`)
      return (await entry.handler(entry.validate(raw))) as InvokeResponse<C>
    }
  }
}

let mongo: MongoMemoryServer
let dir: string
let services: ConnectionServices
let registrar: ReturnType<typeof fakeRegistrar>
let broadcasts: { channel: EventChannel; payload: unknown }[]
let encryptor: ReturnType<typeof fakeEncryptor>
let dispose: () => void

const SECRET = 'Very-Secret-Pw-1'

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
}, 120_000)

afterAll(async () => {
  await mongo?.stop()
})

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-ipc-conn-'))
  encryptor = fakeEncryptor()
  services = await createConnectionServices(dir, encryptor)
  registrar = fakeRegistrar()
  broadcasts = []
  dispose = registerConnectionsIpc(registrar, {
    ...services,
    broadcast: (channel, payload) => broadcasts.push({ channel, payload }),
    now: () => new Date('2026-06-01T00:00:00.000Z')
  })
})

afterEach(async () => {
  dispose()
  await services.manager.closeAll()
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function local(id = 'c1', patch: Partial<ConnectionConfig> = {}): ConnectionConfig {
  const port = Number(new URL(mongo.getUri()).port)
  return {
    ...newConnectionConfig(id, new Date('2026-01-01T00:00:00.000Z')),
    name: 'Local',
    hosts: [{ host: '127.0.0.1', port }],
    ...patch
  }
}

function everything(): string {
  return JSON.stringify(broadcasts)
}

describe('connections IPC', () => {
  it('saves with secrets, lists with flags only, and broadcasts without secret values', async () => {
    const saved = await registrar.call(IPC.connections.save, {
      config: local('c1', { auth: { mechanism: 'DEFAULT', username: 'u' } }),
      secrets: { password: SECRET }
    })
    expect(saved.secrets).toEqual({
      password: true,
      tlsKeyPassphrase: false,
      sshPassword: false,
      sshPassphrase: false,
      awsSessionToken: false
    })
    const list = await registrar.call(IPC.connections.list, undefined)
    expect(list).toEqual([saved])
    expect(broadcasts.at(-1)).toEqual({ channel: 'connections:changed', payload: [saved] })
    expect(JSON.stringify(list)).not.toContain(SECRET)
    expect(everything()).not.toContain(SECRET)
    expect(services.secrets.get('c1').password).toBe(SECRET)
  })

  it('keeps createdAt and lastConnectedAt owned by main on update', async () => {
    await registrar.call(IPC.connections.save, { config: local(), secrets: {} })
    await services.store.touch('c1', new Date('2026-02-02T00:00:00.000Z'))
    const updated = await registrar.call(IPC.connections.save, {
      config: { ...local(), name: 'Renamed', createdAt: '2030-01-01T00:00:00.000Z' },
      secrets: {}
    })
    expect(updated.config.name).toBe('Renamed')
    expect(updated.config.createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(updated.config.lastConnectedAt).toBe('2026-02-02T00:00:00.000Z')
  })

  it('saves nothing when encryption is unavailable', async () => {
    encryptor.available = false
    const error = await registrar
      .call(IPC.connections.save, {
        config: local('c1', { auth: { mechanism: 'DEFAULT', username: 'u' } }),
        secrets: { password: SECRET }
      })
      .catch((e: unknown) => e)
    expect((error as IpcRequestError).code).toBe('errors:secrets.unavailable')
    expect(await registrar.call(IPC.connections.list, undefined)).toEqual([])
    // Without secrets the save works.
    await registrar.call(IPC.connections.save, { config: local(), secrets: {} })
    expect(await registrar.call(IPC.connections.list, undefined)).toHaveLength(1)
  })

  it('rejects invalid requests', async () => {
    for (const [channel, raw] of [
      [IPC.connections.save, null],
      [IPC.connections.save, { config: { ...local(), hosts: [] }, secrets: {} }],
      [IPC.connections.save, { config: local(), secrets: { token: 'x' } }],
      [IPC.connections.test, { config: local('x', { readPreference: 'x' as never }) }],
      [IPC.connections.delete, {}],
      [IPC.connections.connect, { connectionId: 5 }]
    ] as const) {
      const error = await registrar.call(channel, raw).catch((e: unknown) => e)
      expect(error, channel).toBeInstanceOf(IpcRequestError)
      expect((error as IpcRequestError).code).toBe(IPC_ERROR_CODES.invalidRequest)
    }
  })

  it('duplicates config and secrets under a new id', async () => {
    await registrar.call(IPC.connections.save, {
      config: local('c1', { auth: { mechanism: 'DEFAULT', username: 'u' } }),
      secrets: { password: SECRET }
    })
    const copy = await registrar.call(IPC.connections.duplicate, { connectionId: 'c1' })
    expect(copy.config.id).not.toBe('c1')
    expect(copy.config.name).toBe('Local (2)')
    expect(copy.secrets.password).toBe(true)
    expect(services.secrets.get(copy.config.id).password).toBe(SECRET)
    const last = broadcasts.at(-1)?.payload as { secrets: { password: boolean } }[]
    expect(last.map((c) => c.secrets.password)).toEqual([true, true])
    expect(everything()).not.toContain(SECRET)
  })

  it('connects, reports statuses, disconnects and deletes', async () => {
    await registrar.call(IPC.connections.save, { config: local(), secrets: {} })
    const status = await registrar.call(IPC.connections.connect, { connectionId: 'c1' })
    expect(status.state).toBe('connected')
    expect(await registrar.call(IPC.connections.statuses, undefined)).toEqual([status])
    // Reconnect on a connection that answers: nothing changes.
    expect(await registrar.call(IPC.connections.reconnect, { connectionId: 'c1' })).toEqual(status)
    const statusEvents = broadcasts.filter((b) => b.channel === 'connections:status')
    expect(statusEvents.map((b) => (b.payload as { state: string }).state)).toEqual([
      'connecting',
      'connected'
    ])

    await registrar.call(IPC.connections.delete, { connectionId: 'c1' })
    expect(await registrar.call(IPC.connections.statuses, undefined)).toEqual([])
    expect(await registrar.call(IPC.connections.list, undefined)).toEqual([])
    expect(services.secrets.flags('c1').password).toBe(false)
  })

  it('tests a configuration', async () => {
    const result = await registrar.call(IPC.connections.test, { config: local('new'), secrets: {} })
    expect(result.ok).toBe(true)
  })
})

describe('dialog IPC', () => {
  it('validates the kind and returns the chosen path', async () => {
    const reg = fakeRegistrar()
    const kinds: string[] = []
    registerDialogIpc(reg, {
      showOpenDialog: (kind) => {
        kinds.push(kind)
        return Promise.resolve(kind === 'pem' ? '/ca.pem' : null)
      }
    })
    expect(await reg.call(IPC.dialog.openFile, { kind: 'pem' })).toBe('/ca.pem')
    expect(await reg.call(IPC.dialog.openFile, { kind: 'sshKey' })).toBeNull()
    await expect(reg.call(IPC.dialog.openFile, { kind: 'exe' })).rejects.toBeInstanceOf(
      IpcRequestError
    )
    expect(kinds).toEqual(['pem', 'sshKey'])
  })

  it('filters PEM files and leaves SSH keys unfiltered', () => {
    expect(fileFilters('pem')[0]?.extensions).toEqual(['pem', 'crt', 'cer', 'key'])
    expect(fileFilters('sshKey')).toEqual([])
    expect(fileFilters('any')).toEqual([])
  })
})
