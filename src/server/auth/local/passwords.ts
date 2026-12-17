/**
 * Password hashing and rules, temporary passwords and recovery codes of local accounts
 * (features/local-auth.md, "Behaviour details"). Only Node's `crypto`.
 */
import {
  createHash,
  createHmac,
  randomInt,
  randomBytes,
  scrypt,
  timingSafeEqual
} from 'node:crypto'

/** A scrypt hash with its parameters, so they can be raised later. */
export interface PasswordHash {
  algorithm: 'scrypt'
  /** CPU/memory cost, a power of two. */
  N: number
  r: number
  p: number
  /** Base64. */
  salt: string
  /** Base64. */
  hash: string
}

export interface ScryptParams {
  N: number
  r: number
  p: number
}

/** N = 2^15, r = 8, p = 1 (about 32 MiB and some tens of milliseconds per hash). */
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 15, r: 8, p: 1 }
const KEY_BYTES = 32
const SALT_BYTES = 16
/** Upper bound of the stored N, so a tampered file cannot exhaust memory. */
const MAX_N = 2 ** 20

export const MIN_PASSWORD_LENGTH = 12
export const MAX_PASSWORD_LENGTH = 256

/** Without look-alike characters (0/O, 1/I/l). */
export const UNAMBIGUOUS_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const TEMPORARY_PASSWORD_LENGTH = 20
export const RECOVERY_CODE_COUNT = 10
export const RECOVERY_CODE_LENGTH = 10

function deriveKey(password: string, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password.normalize('NFC'),
      salt,
      KEY_BYTES,
      { N: params.N, r: params.r, p: params.p, maxmem: 256 * params.N * params.r + 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key))
    )
  })
}

export async function hashPassword(
  password: string,
  params: ScryptParams = DEFAULT_SCRYPT
): Promise<PasswordHash> {
  const salt = randomBytes(SALT_BYTES)
  const key = await deriveKey(password, salt, params)
  return {
    algorithm: 'scrypt',
    N: params.N,
    r: params.r,
    p: params.p,
    salt: salt.toString('base64'),
    hash: key.toString('base64')
  }
}

export function isPasswordHash(value: unknown): value is PasswordHash {
  if (typeof value !== 'object' || value === null) return false
  const h = value as Record<string, unknown>
  const isPositiveInt = (n: unknown): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n > 0
  return (
    h['algorithm'] === 'scrypt' &&
    isPositiveInt(h['N']) &&
    h['N'] <= MAX_N &&
    (h['N'] & (h['N'] - 1)) === 0 &&
    isPositiveInt(h['r']) &&
    h['r'] <= 32 &&
    isPositiveInt(h['p']) &&
    h['p'] <= 16 &&
    typeof h['salt'] === 'string' &&
    typeof h['hash'] === 'string'
  )
}

/** Constant-time check of a password against a stored hash. */
export async function verifyPassword(password: string, stored: PasswordHash): Promise<boolean> {
  const expected = Buffer.from(stored.hash, 'base64')
  if (expected.length !== KEY_BYTES) return false
  const key = await deriveKey(password, Buffer.from(stored.salt, 'base64'), stored)
  return timingSafeEqual(key, expected)
}

/**
 * Very common passwords of at least 12 characters (a short built-in list; NIST SP 800-63B
 * asks to refuse known-weak values). Compared case-insensitively.
 */
const COMMON_PASSWORDS = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789123',
  '111111111111',
  '000000000000',
  '123123123123',
  'qwertyuiopas',
  'qwertyuiop123',
  'qwerty123456',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'zaq12wsxcde3',
  'asdfghjkl123',
  'password1234',
  'password12345',
  'password123456',
  'passwordpassword',
  'iloveyou1234',
  'administrator',
  'administrator1',
  'adminadmin123',
  'admin1234567',
  'welcome12345',
  'letmein12345',
  'changeme1234',
  'mongrove1234',
  'mongodb12345',
  'abcdefghijkl',
  'abc123abc123',
  'aaaaaaaaaaaa',
  'football1234',
  'baseball1234',
  'sunshine1234',
  'princess1234',
  'starwars1234',
  'trustno11234',
  'superman1234',
  'monkey123456',
  'dragon123456'
])

export type PasswordProblem = 'tooShort' | 'tooLong' | 'sameAsUsername' | 'common'

/** The rules of a new password; null when acceptable. */
export function passwordProblem(password: string, username: string): PasswordProblem | null {
  const length = [...password].length
  if (length < MIN_PASSWORD_LENGTH) return 'tooShort'
  if (length > MAX_PASSWORD_LENGTH) return 'tooLong'
  const lower = password.toLowerCase()
  if (lower === username.toLowerCase()) return 'sameAsUsername'
  if (COMMON_PASSWORDS.has(lower)) return 'common'
  return null
}

function randomString(alphabet: string, length: number): string {
  let result = ''
  for (let i = 0; i < length; i++) result += alphabet[randomInt(alphabet.length)]
  return result
}

/** A one-time password the admin hands over: 20 characters, no look-alikes. */
export function generateTemporaryPassword(): string {
  return randomString(UNAMBIGUOUS_ALPHABET, TEMPORARY_PASSWORD_LENGTH)
}

/** Ten new recovery codes, shown as `XXXXX-XXXXX`. */
export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const code = randomString(CODE_ALPHABET, RECOVERY_CODE_LENGTH)
    return `${code.slice(0, 5)}-${code.slice(5)}`
  })
}

/** Uppercase, without spaces and dashes. */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, '')
}

/**
 * SHA-256 (hex) of a normalized recovery code: what older versions stored. Still accepted,
 * so their codes keep working; new codes are stored with `hmacRecoveryCode`.
 */
export function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex')
}

/** Prefix of a recovery code hash made with `hmacRecoveryCode`. */
export const RECOVERY_HMAC_PREFIX = 'hmac:'

/**
 * `hmac:` + HMAC-SHA-256 (hex) of a normalized recovery code, keyed with a key derived from
 * the server key: a copy of the accounts file alone does not allow testing guesses offline.
 */
export function hmacRecoveryCode(code: string, key: Buffer): string {
  const mac = createHmac('sha256', key).update(normalizeRecoveryCode(code)).digest('hex')
  return `${RECOVERY_HMAC_PREFIX}${mac}`
}

/** A stored recovery code hash (HMAC, or the older plain SHA-256). */
export function isRecoveryCodeHash(value: unknown): value is string {
  return typeof value === 'string' && /^(hmac:)?[0-9a-f]{64}$/.test(value)
}
