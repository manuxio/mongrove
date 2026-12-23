import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IpcRequestError } from '../../ipc/errors'
import { aesGcmEncryptor } from '../../../server/secrets/aes-gcm-encryptor'
import { fakeEncryptor } from './fake-encryptor'
import { SECRETS_FILE, SecretStore } from './secret-store'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-secrets-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('SecretStore', () => {
  it('stores encrypted secrets and reads them back after reload', async () => {
    const store = new SecretStore(dir, fakeEncryptor())
    await store.load()
    const flags = await store.apply('c1', { password: 'hunter2', sshPassphrase: 'pp' })
    expect(flags).toEqual({
      password: true,
      tlsKeyPassphrase: false,
      sshPassword: false,
      sshPassphrase: true,
      awsSessionToken: false
    })

    const file = await readFile(join(dir, SECRETS_FILE), 'utf8')
    expect(file).not.toContain('hunter2')
    expect(file).not.toContain('"pp"')

    const reloaded = new SecretStore(dir, fakeEncryptor())
    await reloaded.load()
    expect(reloaded.get('c1')).toEqual({ password: 'hunter2', sshPassphrase: 'pp' })
    expect(reloaded.get('other')).toEqual({})
  })

  it('applies patches: string sets, null and empty delete, missing keeps', async () => {
    const store = new SecretStore(dir, fakeEncryptor())
    await store.apply('c1', { password: 'a', sshPassword: 'b', tlsKeyPassphrase: 'c' })
    await store.apply('c1', { password: null, sshPassword: '', tlsKeyPassphrase: undefined })
    expect(store.get('c1')).toEqual({ tlsKeyPassphrase: 'c' })
    await store.apply('c1', { tlsKeyPassphrase: 'd' })
    expect(store.get('c1')).toEqual({ tlsKeyPassphrase: 'd' })
  })

  it('lists the connections whose secrets cannot be decrypted', async () => {
    const store = new SecretStore(dir, aesGcmEncryptor(Buffer.alloc(32, 1)))
    await store.apply('c1', { password: 'a' })
    expect(store.unreadable()).toEqual([])
    const changed = new SecretStore(dir, aesGcmEncryptor(Buffer.alloc(32, 2)))
    await changed.load()
    await changed.apply('c2', { password: 'b' })
    expect(changed.unreadable()).toEqual(['c1'])
    await changed.apply('c1', { password: 'again' })
    expect(changed.unreadable()).toEqual([])
  })

  it('copies and deletes', async () => {
    const store = new SecretStore(dir, fakeEncryptor())
    await store.apply('a', { password: 'p' })
    await store.copy('a', 'b')
    expect(store.get('b')).toEqual({ password: 'p' })
    await store.delete('a')
    expect(store.get('a')).toEqual({})
    expect(store.flags('a').password).toBe(false)
    expect(store.get('b')).toEqual({ password: 'p' })
  })

  it('refuses to save when encryption is unavailable and never writes plain text', async () => {
    const encryptor = fakeEncryptor(false)
    const store = new SecretStore(dir, encryptor)
    const error = await store.apply('c1', { password: 'plain' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(IpcRequestError)
    expect((error as IpcRequestError).code).toBe('errors:secrets.unavailable')
    expect((error as Error).message).not.toContain('plain')
    await expect(readFile(join(dir, SECRETS_FILE), 'utf8')).rejects.toThrow()
    // Deleting still works without encryption.
    await expect(store.apply('c1', { password: null })).resolves.toBeDefined()
  })

  it('skips secrets that cannot be decrypted, without logging their value', async () => {
    const store = new SecretStore(dir, fakeEncryptor())
    await store.apply('c1', { password: 'p1', sshPassword: 's1' })
    const broken = fakeEncryptor()
    broken.decrypt = (data) => {
      const text = data.toString('utf8')
      if (text.includes(Buffer.from('p1').toString('hex'))) throw new Error('cannot decrypt')
      return fakeEncryptor().decrypt(data)
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const reloaded = new SecretStore(dir, broken)
    await reloaded.load()
    expect(reloaded.get('c1')).toEqual({ sshPassword: 's1' })
    expect(JSON.stringify(warn.mock.calls)).not.toContain('p1')
    warn.mockRestore()
  })

  it('ignores a corrupted file', async () => {
    const store = new SecretStore(dir, fakeEncryptor())
    await store.apply('c1', { password: 'x' })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(dir, SECRETS_FILE), '{"connections": {"c1": {"password": 5}}}')
    const reloaded = new SecretStore(dir, fakeEncryptor())
    await reloaded.load()
    expect(reloaded.get('c1')).toEqual({})
  })
})
