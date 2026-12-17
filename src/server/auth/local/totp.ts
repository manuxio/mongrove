/**
 * One-time passwords for local accounts (features/local-auth.md): HOTP (RFC 4226), TOTP
 * (RFC 6238, SHA-1, 30-second step, 6 digits) and the base32 encoding (RFC 4648) used by
 * authenticator apps. Only Node's `crypto`.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const TOTP_STEP_SECONDS = 30
export const TOTP_DIGITS = 6
/** 160-bit secrets, as RFC 4226 recommends. */
export const TOTP_SECRET_BYTES = 20
/** Steps accepted around the current one (previous and next). */
export const TOTP_WINDOW = 1
export const TOTP_ISSUER = 'Mongrove'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

/** Base32 without padding (what `otpauth://` URIs carry). */
export function base32Encode(data: Buffer): string {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of data) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return output
}

/**
 * Decodes base32: case-insensitive, spaces, dashes and `=` padding ignored. Throws on any
 * other character.
 */
export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index === -1) throw new Error('Invalid base32 character')
    value = ((value << 5) | index) & 0xffff
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

/** A new random TOTP secret. */
export function generateTotpSecret(): Buffer {
  return randomBytes(TOTP_SECRET_BYTES)
}

/** HOTP (RFC 4226) with HMAC-SHA-1 and dynamic truncation. */
export function hotp(secret: Buffer, counter: number | bigint, digits = TOTP_DIGITS): string {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(counter))
  const hmac = createHmac('sha1', secret).update(message).digest()
  const offset = (hmac[hmac.length - 1] ?? 0) & 0x0f
  const binary =
    (((hmac[offset] ?? 0) & 0x7f) << 24) |
    ((hmac[offset + 1] ?? 0) << 16) |
    ((hmac[offset + 2] ?? 0) << 8) |
    (hmac[offset + 3] ?? 0)
  return String(binary % 10 ** digits).padStart(digits, '0')
}

/** The TOTP time step of a moment (milliseconds since the epoch). */
export function totpStep(timeMs: number): number {
  return Math.floor(timeMs / 1000 / TOTP_STEP_SECONDS)
}

/** The TOTP code at a moment. */
export function totpAt(secret: Buffer, timeMs: number, digits = TOTP_DIGITS): string {
  return hotp(secret, totpStep(timeMs), digits)
}

/** Keeps only the digits of a typed code ("123 456" → "123456"). */
export function normalizeCode(code: string): string {
  return code.replace(/[\s-]/g, '')
}

/**
 * Checks a code against the previous, current and next step. Steps at or before
 * `lastUsedStep` are refused (a code works once). Returns the matching step, or null.
 */
export function verifyTotp(
  secret: Buffer,
  code: string,
  nowMs: number,
  lastUsedStep: number | null = null
): number | null {
  const typed = normalizeCode(code)
  if (!/^\d+$/.test(typed) || typed.length !== TOTP_DIGITS) return null
  const current = totpStep(nowMs)
  let found: number | null = null
  // Every candidate is computed and compared, so timing does not reveal which one matched.
  for (let step = current - TOTP_WINDOW; step <= current + TOTP_WINDOW; step++) {
    const expected = Buffer.from(hotp(secret, step))
    const matches = timingSafeEqual(expected, Buffer.from(typed))
    if (matches && found === null && (lastUsedStep === null || step > lastUsedStep)) found = step
  }
  return found
}

/** The `otpauth://totp/...` URI of an authenticator app's QR code. */
export function otpauthUri(secret: Buffer, account: string, issuer = TOTP_ISSUER): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
  const params = new URLSearchParams({
    secret: base32Encode(secret),
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS)
  })
  return `otpauth://totp/${label}?${params.toString()}`
}
