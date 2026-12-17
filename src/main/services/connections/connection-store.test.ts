import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { newConnectionConfig } from '@shared/connections/defaults'
import type { ConnectionConfig } from '@shared/types/connection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IpcRequestError } from '../../ipc/errors'
import { CONNECTIONS_FILE, ConnectionStore, numberedName } from './connection-store'

const NOW = new Date('2026-03-01T10:00:00.000Z')
let dir: string

function make(id: string, name: string): ConnectionConfig {
  return { ...newConnectionConfig(id, NOW), name }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-conns-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('ConnectionStore', () => {
  it('saves, lists, updates, persists and deletes', async () => {
    const store = new ConnectionStore(dir)
    await store.load()
    expect(store.list()).toEqual([])
    await store.save(make('a', 'A'))
    await store.save(make('b', 'B'))
    await store.save({ ...make('a', 'A2') })
    expect(store.list().map((c) => c.name)).toEqual(['A2', 'B'])

    const reloaded = new ConnectionStore(dir)
    await reloaded.load()
    expect(reloaded.list()).toEqual(store.list())

    expect(await store.delete('a')).toBe(true)
    expect(await store.delete('a')).toBe(false)
    expect(store.get('a')).toBeUndefined()
    expect(() => store.require('a')).toThrow(IpcRequestError)
  })

  it('returns copies that cannot mutate the store', async () => {
    const store = new ConnectionStore(dir)
    await store.save(make('a', 'A'))
    store.get('a')!.name = 'changed'
    store.list()[0]!.hosts.push({ host: 'x', port: 1 })
    expect(store.get('a')).toEqual(make('a', 'A'))
  })

  it('duplicates with a new id and a numbered name right after the original', async () => {
    const store = new ConnectionStore(dir)
    await store.save({ ...make('a', 'Prod'), lastConnectedAt: NOW.toISOString() })
    await store.save(make('z', 'Other'))
    const later = new Date('2026-04-01T00:00:00.000Z')
    const copy = await store.duplicate('a', later)
    expect(copy.id).not.toBe('a')
    expect(copy.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(copy.name).toBe('Prod (2)')
    expect(copy.createdAt).toBe(later.toISOString())
    expect(copy.lastConnectedAt).toBeUndefined()
    expect(store.list().map((c) => c.name)).toEqual(['Prod', 'Prod (2)', 'Other'])
    expect((await store.duplicate('a', later)).name).toBe('Prod (3)')
    expect((await store.duplicate(copy.id, later, 'Custom')).name).toBe('Custom')
    await expect(store.duplicate('missing', later)).rejects.toBeInstanceOf(IpcRequestError)
  })

  it('records lastConnectedAt', async () => {
    const store = new ConnectionStore(dir)
    await store.save(make('a', 'A'))
    await store.touch('a', NOW)
    expect(store.get('a')?.lastConnectedAt).toBe(NOW.toISOString())
  })

  it('emits change events with the full list', async () => {
    const store = new ConnectionStore(dir)
    const listener = vi.fn()
    const off = store.onChange(listener)
    await store.save(make('a', 'A'))
    expect(listener).toHaveBeenLastCalledWith([make('a', 'A')])
    off()
    await store.delete('a')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('skips invalid entries on load', async () => {
    await writeFile(
      join(dir, CONNECTIONS_FILE),
      JSON.stringify({ version: 1, connections: [make('a', 'A'), { id: 'bad' }, make('a', 'dup')] })
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const store = new ConnectionStore(dir)
    await store.load()
    warn.mockRestore()
    expect(store.list()).toEqual([make('a', 'A')])
  })

  it('converts connection strings saved before the option allow list', async () => {
    const legacy: ConnectionConfig = {
      ...make('u', 'U'),
      kind: 'uri',
      hosts: [],
      uri: 'mongodb+srv://h.example.net/?tls=true&tlsAllowInvalidCertificates=true&tlsCertificateKeyFilePassword=kp&retryWrites=true',
      tls: { enabled: true, allowInvalidCertificates: false, allowInvalidHostnames: false }
    }
    await writeFile(
      join(dir, CONNECTIONS_FILE),
      JSON.stringify({ version: 1, connections: [legacy] })
    )
    const store = new ConnectionStore(dir)
    await store.load()
    const [loaded] = store.list()
    expect(loaded?.uri).toBe('mongodb+srv://h.example.net/?retryWrites=true')
    expect(loaded?.tls.allowInvalidCertificates).toBe(true)
    expect(JSON.stringify(store.list())).not.toContain('kp')
  })
})

describe('numberedName', () => {
  it('finds the first free number and strips an existing suffix', () => {
    expect(numberedName('A', ['A'])).toBe('A (2)')
    expect(numberedName('A', ['A', 'A (2)'])).toBe('A (3)')
    expect(numberedName('A (2)', ['A', 'A (2)'])).toBe('A (3)')
  })
})
