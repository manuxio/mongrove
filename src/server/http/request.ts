import type { IncomingMessage } from 'node:http'
import { BlockList, isIP } from 'node:net'

/** Cookies of a request (first value wins; malformed pairs are skipped). */
export function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>()
  if (!header) return cookies
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const name = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (name === '' || cookies.has(name)) continue
    try {
      cookies.set(name, decodeURIComponent(value))
    } catch {
      // Malformed percent-encoding: skip this cookie.
    }
  }
  return cookies
}

export function cookieOf(request: IncomingMessage, name: string): string | undefined {
  return parseCookies(request.headers.cookie).get(name)
}

function firstHeader(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  // Proxies may append: "https, http" → the first hop is the client's.
  return raw?.split(',')[0]?.trim() || undefined
}

/**
 * The origin the client used to reach the server. Behind a trusted proxy
 * (`MONGROVE_TRUST_PROXY=true`) it comes from `X-Forwarded-Proto` / `X-Forwarded-Host`;
 * otherwise those headers are ignored, since any client can send them.
 */
export function requestOrigin(request: IncomingMessage, trustProxy: boolean): string | undefined {
  const encrypted = (request.socket as { encrypted?: boolean }).encrypted === true
  let proto = encrypted ? 'https' : 'http'
  let host = firstHeader(request.headers.host)
  if (trustProxy) {
    const forwardedProto = firstHeader(request.headers['x-forwarded-proto'])
    const forwardedHost = firstHeader(request.headers['x-forwarded-host'])
    if (forwardedProto === 'http' || forwardedProto === 'https') proto = forwardedProto
    if (forwardedHost) host = forwardedHost
  }
  if (!host) return undefined
  try {
    return new URL(`${proto}://${host}`).origin
  } catch {
    return undefined
  }
}

/**
 * CSRF check for state-changing requests: the `Origin` header (or, without it, the origin
 * of `Referer`) must be one of the allowed origins (the public origin and its aliases).
 */
export function isSameOrigin(request: IncomingMessage, allowed: ReadonlySet<string>): boolean {
  const origin = request.headers.origin
  if (typeof origin === 'string' && origin !== '') return allowed.has(origin)
  const referer = request.headers.referer
  if (typeof referer !== 'string' || referer === '') return false
  try {
    return allowed.has(new URL(referer).origin)
  } catch {
    return false
  }
}

export class BodyTooLargeError extends Error {
  override readonly name = 'BodyTooLargeError'
}

/** Reads the request body as text, failing past `maxBytes`. */
export function readBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false
    request.on('data', (chunk: Buffer) => {
      if (done) return
      size += chunk.length
      if (size > maxBytes) {
        done = true
        reject(new BodyTooLargeError('Request body too large'))
        request.resume()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
    request.on('error', (error) => {
      if (done) return
      done = true
      reject(error)
    })
  })
}

/** Query parameter of `/auth/login` with the path (+ query + hash) to return to after sign-in. */
export const RETURN_TO_PARAM = 'returnTo'

/** Base URL for `safeNextPath` when the caller has no public origin (tests). */
const PLACEHOLDER_ORIGIN = 'http://mongrove.invalid'

/**
 * A safe local redirect target: an absolute path on this server, never another origin.
 * The value is resolved like a browser would resolve it against `origin` (the public
 * origin); anything that lands on another origin, contains control characters (browsers
 * strip tabs and newlines, so `/\t/evil.example` would become `//evil.example`) or points at
 * the sign-in or API routes becomes `/`. The result is the normalized path, query and hash.
 */
export function safeNextPath(
  value: string | null | undefined,
  origin: string = PLACEHOLDER_ORIGIN
): string {
  if (!value || value.length > 2048 || !value.startsWith('/')) return '/'
  // eslint-disable-next-line no-control-regex -- control characters are what is refused
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return '/'
  let base: URL
  let resolved: URL
  try {
    base = new URL(origin)
    resolved = new URL(value, base)
  } catch {
    return '/'
  }
  if (resolved.origin !== base.origin) return '/'
  const path = resolved.pathname
  if (path.startsWith('//') || path.startsWith('/auth/') || path.startsWith('/api/')) return '/'
  if (path === '/auth' || path === '/api') return '/'
  return `${path}${resolved.search}${resolved.hash}`
}

/**
 * Which proxies in front of the server are trusted to report the client's address in
 * `X-Forwarded-For` (`MONGROVE_TRUSTED_PROXIES`, used with `MONGROVE_TRUST_PROXY=true`):
 * a number of hops, or a list of addresses and CIDR ranges.
 */
export type TrustedProxies = { hops: number } | { list: BlockList; text: string }

/** The default behind a trusted proxy: one hop (the proxy that connects to the server). */
export const ONE_PROXY_HOP: TrustedProxies = { hops: 1 }

/** An IPv4-mapped IPv6 address (`::ffff:10.0.0.1`) as plain IPv4. */
function plainAddress(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  return mapped?.[1] ?? address
}

/**
 * Parses `MONGROVE_TRUSTED_PROXIES`: a hop count (1 to 10), or a comma-separated list of
 * IPv4 / IPv6 addresses and CIDR ranges. Returns an error message when invalid.
 */
export function parseTrustedProxies(raw: string): TrustedProxies | string {
  const text = raw.trim()
  if (/^\d+$/.test(text)) {
    const hops = Number(text)
    return hops >= 1 && hops <= 10 ? { hops } : 'a hop count must be from 1 to 10'
  }
  const list = new BlockList()
  const entries = text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (entries.length === 0) return 'expected a hop count or a list of addresses / CIDR ranges'
  for (const entry of entries) {
    const [address = '', prefixText, extra] = entry.split('/')
    const family = isIP(address)
    const type = family === 4 ? 'ipv4' : family === 6 ? 'ipv6' : null
    if (type === null || extra !== undefined) return `"${entry}" is not an address or CIDR range`
    if (prefixText === undefined) {
      list.addAddress(address, type)
      continue
    }
    const prefix = /^\d{1,3}$/.test(prefixText) ? Number(prefixText) : -1
    if (prefix < 0 || prefix > (type === 'ipv4' ? 32 : 128)) {
      return `"${entry}" has an invalid prefix length`
    }
    list.addSubnet(address, prefix, type)
  }
  return { list, text: entries.join(',') }
}

function isTrusted(list: BlockList, address: string): boolean {
  const plain = plainAddress(address)
  const family = isIP(plain)
  if (family === 0) return false
  return list.check(plain, family === 4 ? 'ipv4' : 'ipv6')
}

/**
 * The client's address, for rate limiting. Without trusted proxies, the socket's. Behind
 * them, the chain is the `X-Forwarded-For` entries followed by the socket address, and the
 * client is the right-most address that is not a trusted proxy: with a hop count, the entry
 * that many places from the right; with a list, the first address from the right outside it.
 * Entries further left are written by the client and never used.
 */
export function clientAddress(request: IncomingMessage, proxies: TrustedProxies | null): string {
  const socket = request.socket.remoteAddress ?? 'unknown'
  if (proxies === null) return plainAddress(socket)
  const header = request.headers['x-forwarded-for']
  const raw = Array.isArray(header) ? header.join(',') : (header ?? '')
  const chain = [
    ...raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
    socket
  ].map(plainAddress)
  if ('hops' in proxies) return chain[Math.max(0, chain.length - 1 - proxies.hops)] ?? socket
  for (let index = chain.length - 1; index >= 0; index--) {
    const address = chain[index] ?? ''
    if (!isTrusted(proxies.list, address)) return address
  }
  // Every hop is a trusted proxy: the left-most is the closest to the client.
  return chain[0] ?? socket
}

/** The proxies to skip when reading the client's address: none unless the proxy is trusted. */
export function trustedProxiesOf(config: {
  trustProxy: boolean
  trustedProxies?: TrustedProxies
}): TrustedProxies | null {
  return config.trustProxy ? (config.trustedProxies ?? ONE_PROXY_HOP) : null
}
