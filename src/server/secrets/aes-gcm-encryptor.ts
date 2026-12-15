import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Encryptor } from '../../main/services/secrets/secret-store'

const VERSION = 1
const IV_BYTES = 12
const TAG_BYTES = 16
const HEADER_BYTES = 1 + IV_BYTES + TAG_BYTES

/**
 * Binary encryption with AES-256-GCM: `[version][12-byte random IV][16-byte tag][ciphertext]`.
 * Authenticated: a modified ciphertext, IV or tag, or a different key, fails to decrypt.
 */
export interface BinaryEncryptor {
  encryptBytes(plain: Buffer): Buffer
  decryptBytes(data: Buffer): Buffer
}

/**
 * Server-mode `Encryptor` (features/server-mode.md): AES-256-GCM with the key from
 * `MONGROVE_SECRET_KEY`. Always available once constructed.
 */
export function aesGcmEncryptor(key: Buffer): Encryptor & BinaryEncryptor {
  if (key.length !== 32) throw new Error('AES-256-GCM needs a 32-byte key')
  // Private copy: later changes to the caller's buffer do not affect it.
  const secret = Buffer.from(key)

  const encryptBytes = (plain: Buffer): Buffer => {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', secret, iv)
    const body = Buffer.concat([cipher.update(plain), cipher.final()])
    return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body])
  }

  const decryptBytes = (data: Buffer): Buffer => {
    if (data.length < HEADER_BYTES || data[0] !== VERSION) {
      throw new Error('Unsupported ciphertext')
    }
    const iv = data.subarray(1, 1 + IV_BYTES)
    const tag = data.subarray(1 + IV_BYTES, HEADER_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', secret, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data.subarray(HEADER_BYTES)), decipher.final()])
  }

  return {
    isAvailable: () => true,
    encrypt: (plain) => encryptBytes(Buffer.from(plain, 'utf8')),
    decrypt: (data) => decryptBytes(data).toString('utf8'),
    encryptBytes,
    decryptBytes
  }
}
