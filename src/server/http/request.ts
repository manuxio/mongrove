import type { IncomingMessage } from 'node:http'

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

/** A safe local redirect target: an absolute path on this server, never another origin. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return '/'
  }
  if (/[\r\n]/.test(value) || value.length > 2048) return '/'
  if (value.startsWith('/auth/') || value.startsWith('/api/')) return '/'
  return value
}
