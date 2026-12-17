import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SSH_HOST_KEY_ERROR_CODES } from '@shared/types/ssh-host-keys'
import { validateRemoveHostKeyRequest, validateTrustHostKeyRequest } from '../../ipc/ssh-host-keys'
import { KNOWN_HOSTS_FILE, KnownHostsStore } from './known-hosts-store'
import { SSH_ERROR_CODES } from './ssh-tunnel'

const KEY = { keyType: 'ssh-ed25519', fingerprint: `SHA256:${'a'.repeat(43)}` }
const OTHER = { keyType: 'ssh-ed25519', fingerprint: `SHA256:${'b'.repeat(43)}` }

let dir: string
let clock: number
let store: KnownHostsStore

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-known-hosts-'))
  clock = Date.parse('2026-12-17T10:00:00.000Z')
  store = new KnownHostsStore(dir, { now: () => new Date(clock), presentedTtlMs: 60_000 })
  await store.load()
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('KnownHostsStore', () => {
  it('refuses an unknown host with the presented key', () => {
    const error = store.check('SSH.Example.test', 22, KEY)
    expect(error?.code).toBe(SSH_ERROR_CODES.hostKeyUnknown)
    expect(error?.hostKey).toEqual({ host: 'ssh.example.test', port: 22, ...KEY })
  })

  it('trusts a presented key, persists it and accepts it afterwards', async () => {
    store.check('ssh.example.test', 22, KEY)
    const trusted = await store.trust({ host: 'SSH.example.test', port: 22, ...KEY })
    expect(trusted).toEqual({
      host: 'ssh.example.test',
      port: 22,
      ...KEY,
      addedAt: '2026-12-17T10:00:00.000Z'
    })
    expect(store.check('ssh.example.test', 22, KEY)).toBeNull()
    // Another port of the same host is a different entry.
    expect(store.check('ssh.example.test', 2222, KEY)?.code).toBe(SSH_ERROR_CODES.hostKeyUnknown)

    const reloaded = new KnownHostsStore(dir)
    expect(await reloaded.load()).toEqual([trusted])
    const file = JSON.parse(await readFile(join(dir, KNOWN_HOSTS_FILE), 'utf8')) as unknown
    expect(file).toEqual({ version: 1, hosts: [trusted] })
  })

  it('only trusts keys the host presented recently', async () => {
    await expect(store.trust({ host: 'h', port: 22, ...KEY })).rejects.toMatchObject({
      code: SSH_HOST_KEY_ERROR_CODES.notPresented
    })
    store.check('h', 22, KEY)
    await expect(store.trust({ host: 'h', port: 22, ...OTHER })).rejects.toMatchObject({
      code: SSH_HOST_KEY_ERROR_CODES.notPresented
    })
    clock += 61_000
    await expect(store.trust({ host: 'h', port: 22, ...KEY })).rejects.toMatchObject({
      code: SSH_HOST_KEY_ERROR_CODES.notPresented
    })
    expect(store.list()).toEqual([])
  })

  it('refuses a changed key and replaces it only with replace', async () => {
    store.check('h', 22, KEY)
    await store.trust({ host: 'h', port: 22, ...KEY })

    const error = store.check('h', 22, OTHER)
    expect(error?.code).toBe(SSH_ERROR_CODES.hostKeyMismatch)
    expect(error?.hostKey).toEqual({
      host: 'h',
      port: 22,
      ...OTHER,
      knownKeyType: KEY.keyType,
      knownFingerprint: KEY.fingerprint
    })
    await expect(store.trust({ host: 'h', port: 22, ...OTHER })).rejects.toMatchObject({
      code: SSH_HOST_KEY_ERROR_CODES.mismatch
    })
    expect(store.get('h', 22)?.fingerprint).toBe(KEY.fingerprint)

    await store.trust({ host: 'h', port: 22, ...OTHER, replace: true })
    expect(store.get('h', 22)?.fingerprint).toBe(OTHER.fingerprint)
    expect(store.check('h', 22, KEY)?.code).toBe(SSH_ERROR_CODES.hostKeyMismatch)
  })

  it('treats trusting the already trusted key as done', async () => {
    store.check('h', 22, KEY)
    const first = await store.trust({ host: 'h', port: 22, ...KEY })
    expect(await store.trust({ host: 'h', port: 22, ...KEY })).toEqual(first)
  })

  it('removes keys and lists them sorted', async () => {
    for (const [host, port] of [
      ['b.test', 22],
      ['a.test', 2222],
      ['a.test', 22]
    ] as const) {
      store.check(host, port, KEY)
      await store.trust({ host, port, ...KEY })
    }
    expect(store.list().map((k) => `${k.host}:${k.port}`)).toEqual([
      'a.test:22',
      'a.test:2222',
      'b.test:22'
    ])
    expect(await store.remove('A.test', 2222)).toBe(true)
    expect(await store.remove('a.test', 2222)).toBe(false)
    expect(store.list()).toHaveLength(2)
    expect(store.check('a.test', 2222, KEY)?.code).toBe(SSH_ERROR_CODES.hostKeyUnknown)
  })

  it('skips invalid and duplicate entries of the file', async () => {
    const valid = { host: 'H', port: 22, ...KEY, addedAt: '2026-01-01T00:00:00.000Z' }
    await writeFile(
      join(dir, KNOWN_HOSTS_FILE),
      JSON.stringify({
        version: 1,
        hosts: [
          valid,
          { ...valid, fingerprint: OTHER.fingerprint },
          { ...valid, host: 'x', fingerprint: 'md5:aa' },
          { ...valid, host: 'y', port: 0 },
          'nonsense'
        ]
      })
    )
    const loaded = await new KnownHostsStore(dir).load()
    expect(loaded).toEqual([{ ...valid, host: 'h' }])
  })

  it('starts empty when the file is missing or corrupted', async () => {
    await writeFile(join(dir, KNOWN_HOSTS_FILE), '{ not json')
    expect(await new KnownHostsStore(dir).load()).toEqual([])
  })
})

describe('sshHostKeys request validation', () => {
  it('accepts well-formed requests', () => {
    expect(validateTrustHostKeyRequest({ host: 'h', port: 22, ...KEY, replace: true })).toEqual({
      host: 'h',
      port: 22,
      ...KEY,
      replace: true
    })
    expect(validateRemoveHostKeyRequest({ host: 'h', port: 22 })).toEqual({ host: 'h', port: 22 })
  })

  it('rejects malformed requests', () => {
    for (const bad of [
      null,
      { host: '', port: 22, ...KEY },
      { host: 'h', port: 70000, ...KEY },
      { host: 'h', port: 22, keyType: 'bad type', fingerprint: KEY.fingerprint },
      { host: 'h', port: 22, keyType: KEY.keyType, fingerprint: 'MD5:00' },
      { host: 'h', port: 22, ...KEY, replace: 'yes' }
    ]) {
      expect(() => validateTrustHostKeyRequest(bad)).toThrow()
    }
    expect(() => validateRemoveHostKeyRequest({ host: 'h', port: 1.5 })).toThrow()
  })
})
