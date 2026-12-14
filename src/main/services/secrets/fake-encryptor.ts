import type { Encryptor } from './secret-store'

/** Test helper: reversible fake encryption (hex + marker), so files never hold plain text. */
export function fakeEncryptor(available = true): Encryptor & { available: boolean } {
  return {
    available,
    isAvailable() {
      return this.available
    },
    encrypt(plain) {
      return Buffer.from(`enc:${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8')
    },
    decrypt(data) {
      const text = data.toString('utf8')
      if (!text.startsWith('enc:')) throw new Error('bad ciphertext')
      return Buffer.from(text.slice(4), 'hex').toString('utf8')
    }
  }
}
