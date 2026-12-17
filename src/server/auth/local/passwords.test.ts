import { describe, expect, it } from 'vitest'
import {
  RECOVERY_CODE_COUNT,
  TEMPORARY_PASSWORD_LENGTH,
  UNAMBIGUOUS_ALPHABET,
  generateRecoveryCodes,
  generateTemporaryPassword,
  hashPassword,
  hashRecoveryCode,
  isPasswordHash,
  passwordProblem,
  verifyPassword
} from './passwords'

const FAST = { N: 2 ** 10, r: 8, p: 1 }

describe('password hashing', () => {
  it('stores scrypt with its parameters and a random salt, and verifies', async () => {
    const a = await hashPassword('correct horse battery', FAST)
    const b = await hashPassword('correct horse battery', FAST)
    expect(a).toMatchObject({ algorithm: 'scrypt', N: 1024, r: 8, p: 1 })
    expect(a.salt).not.toBe(b.salt)
    expect(a.hash).not.toBe(b.hash)
    expect(await verifyPassword('correct horse battery', a)).toBe(true)
    expect(await verifyPassword('correct horse batterY', a)).toBe(false)
  })

  it('uses N = 2^15, r = 8, p = 1 by default', async () => {
    const hash = await hashPassword('a default-cost password')
    expect(hash).toMatchObject({ N: 2 ** 15, r: 8, p: 1 })
    expect(Buffer.from(hash.salt, 'base64')).toHaveLength(16)
    expect(Buffer.from(hash.hash, 'base64')).toHaveLength(32)
    expect(await verifyPassword('a default-cost password', hash)).toBe(true)
  })

  it('refuses malformed or excessive stored parameters', () => {
    const base = { algorithm: 'scrypt', N: 1024, r: 8, p: 1, salt: 'AA==', hash: 'AA==' }
    expect(isPasswordHash(base)).toBe(true)
    expect(isPasswordHash({ ...base, N: 1000 })).toBe(false)
    expect(isPasswordHash({ ...base, N: 2 ** 24 })).toBe(false)
    expect(isPasswordHash({ ...base, algorithm: 'md5' })).toBe(false)
    expect(isPasswordHash(null)).toBe(false)
  })
})

describe('password rules', () => {
  it('needs 12 to 256 characters, not the username, not a common password', () => {
    expect(passwordProblem('short', 'alice')).toBe('tooShort')
    expect(passwordProblem('x'.repeat(257), 'alice')).toBe('tooLong')
    expect(passwordProblem('alice.example', 'Alice.Example')).toBe('sameAsUsername')
    expect(passwordProblem('Password1234', 'alice')).toBe('common')
    expect(passwordProblem('a quiet green river', 'alice')).toBeNull()
  })
})

describe('temporary passwords and recovery codes', () => {
  it('makes 20-character temporary passwords without look-alikes', () => {
    const password = generateTemporaryPassword()
    expect(password).toHaveLength(TEMPORARY_PASSWORD_LENGTH)
    for (const char of password) expect(UNAMBIGUOUS_ALPHABET).toContain(char)
    expect(generateTemporaryPassword()).not.toBe(password)
  })

  it('makes 10 distinct codes of 10 characters, hashed in a normalized form', () => {
    const codes = generateRecoveryCodes()
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT)
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT)
    for (const code of codes) expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
    const [first = ''] = codes
    expect(hashRecoveryCode(first)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashRecoveryCode(first.toLowerCase().replace('-', ' '))).toBe(hashRecoveryCode(first))
  })
})
