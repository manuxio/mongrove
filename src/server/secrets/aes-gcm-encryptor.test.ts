import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SECRETS_FILE, SecretStore } from '../../main/services/secrets/secret-store'
import { aesGcmEncryptor } from './aes-gcm-encryptor'

describe('aesGcmEncryptor', () => {
  const key = randomBytes(32)

  it('round-trips text and bytes', () => {
    const encryptor = aesGcmEncryptor(key)
    expect(encryptor.isAvailable()).toBe(true)
    expect(encryptor.decrypt(encryptor.encrypt('hunter2 ✓'))).toBe('hunter2 ✓')
    const bytes = randomBytes(1000)
    expect(encryptor.decryptBytes(encryptor.encryptBytes(bytes)).equals(bytes)).toBe(true)
  })

  it('uses a random IV: the same text encrypts differently', () => {
    const encryptor = aesGcmEncryptor(key)
    const a = encryptor.encrypt('same')
    const b = encryptor.encrypt('same')
    expect(a.equals(b)).toBe(false)
    expect(a.toString('utf8')).not.toContain('same')
  })

  it('is authenticated: tampering or another key fails', () => {
    const encryptor = aesGcmEncryptor(key)
    const data = encryptor.encrypt('secret')
    for (const index of [1, 13, data.length - 1]) {
      const tampered = Buffer.from(data)
      tampered[index] = (tampered[index] ?? 0) ^ 0x01
      expect(() => encryptor.decrypt(tampered)).toThrow()
    }
    expect(() => aesGcmEncryptor(randomBytes(32)).decrypt(data)).toThrow()
    expect(() => encryptor.decrypt(Buffer.from('short'))).toThrow()
  })

  it('requires a 32-byte key', () => {
    expect(() => aesGcmEncryptor(randomBytes(16))).toThrow()
  })

  it('backs the SecretStore: no plain text on disk, readable after reload', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mongrove-aes-'))
    try {
      const store = new SecretStore(dir, aesGcmEncryptor(key))
      await store.apply('c1', { password: 'p4ssw0rd-very-secret' })
      const file = await readFile(join(dir, SECRETS_FILE), 'utf8')
      expect(file).not.toContain('p4ssw0rd')
      const reloaded = new SecretStore(dir, aesGcmEncryptor(key))
      await reloaded.load()
      expect(reloaded.get('c1')).toEqual({ password: 'p4ssw0rd-very-secret' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
