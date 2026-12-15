import { randomBytes } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { aesGcmEncryptor } from '../secrets/aes-gcm-encryptor'
import { MAX_UPLOAD_BYTES, UPLOADS_DIR, UploadStore, validateUploadRequest } from './upload-store'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-uploads-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

const pem = '-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIU\n-----END CERTIFICATE-----\n'

describe('UploadStore', () => {
  it('stores files encrypted and reads them back by ref', async () => {
    const store = new UploadStore(dir, aesGcmEncryptor(randomBytes(32)))
    const request = validateUploadRequest({
      kind: 'pem',
      name: 'ca.pem',
      contentBase64: Buffer.from(pem).toString('base64')
    })
    const { ref } = await store.save(request)
    expect(ref).toMatch(/^upload:[0-9a-f-]{36}$/)
    expect((await store.read(ref)).toString('utf8')).toBe(pem)
    expect(await store.exists(ref)).toBe(true)

    const files = await readdir(join(dir, UPLOADS_DIR))
    expect(files).toHaveLength(1)
    const raw = await readFile(join(dir, UPLOADS_DIR, files[0] ?? ''))
    expect(raw.toString('latin1')).not.toContain('BEGIN CERTIFICATE')
    expect(raw.toString('latin1')).not.toContain('ca.pem')

    await store.remove(ref)
    expect(await store.exists(ref)).toBe(false)
  })

  it('accepts exactly 1 MiB and refuses more', async () => {
    const store = new UploadStore(dir, aesGcmEncryptor(randomBytes(32)))
    const max = randomBytes(MAX_UPLOAD_BYTES).toString('base64')
    const { ref } = await store.save(
      validateUploadRequest({ kind: 'sshKey', name: 'id_ed25519', contentBase64: max })
    )
    expect((await store.read(ref)).length).toBe(MAX_UPLOAD_BYTES)

    const over = randomBytes(MAX_UPLOAD_BYTES + 1).toString('base64')
    await expect(
      store.save(validateUploadRequest({ kind: 'sshKey', name: 'big', contentBase64: over }))
    ).rejects.toThrow('larger than')
    const huge = 'A'.repeat(MAX_UPLOAD_BYTES * 2)
    expect(() => validateUploadRequest({ kind: 'pem', name: 'x', contentBase64: huge })).toThrow()
  })

  it('validates the request', () => {
    const content = Buffer.from('x').toString('base64')
    expect(() =>
      validateUploadRequest({ kind: 'exe', name: 'x', contentBase64: content })
    ).toThrow()
    expect(() => validateUploadRequest({ kind: 'pem', name: '', contentBase64: content })).toThrow()
    expect(() => validateUploadRequest({ kind: 'pem', name: 'x', contentBase64: '' })).toThrow()
    expect(() => validateUploadRequest({ kind: 'pem', name: 'x', contentBase64: '%%%' })).toThrow()
    expect(() => validateUploadRequest('nope')).toThrow()
  })

  it('reads nothing but valid upload refs (no local paths)', async () => {
    const store = new UploadStore(dir, aesGcmEncryptor(randomBytes(32)))
    for (const ref of ['/etc/passwd', 'upload:../../secrets.json', 'upload:', 'C:\\x']) {
      await expect(store.read(ref)).rejects.toMatchObject({ code: 'ENOENT' })
    }
    await expect(store.read('upload:00000000-0000-0000-0000-000000000000')).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })
})
