import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** Prefixes of the OAuth token values (personal tokens use `MCP_TOKEN_PREFIX`). */
export const ACCESS_TOKEN_PREFIX = 'mgv_at_'
export const REFRESH_TOKEN_PREFIX = 'mgv_rt_'

/** SHA-256 of a token value, hex. Only hashes are ever stored. */
export function hashToken(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/** A random value: `prefix` + 32 random bytes, base64url. */
export function randomToken(prefix = ''): string {
  return `${prefix}${randomBytes(32).toString('base64url')}`
}

/** A random identifier (not a secret): 16 random bytes, base64url. */
export function randomId(): string {
  return randomBytes(16).toString('base64url')
}

/** Constant-time comparison of two strings. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  return left.length === right.length && timingSafeEqual(left, right)
}

/** PKCE S256: base64url(SHA-256(verifier)). */
export function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url')
}

/** RFC 7636: 43 to 128 characters of [A-Za-z0-9-._~]. */
export const PKCE_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/
