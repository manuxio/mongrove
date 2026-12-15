/**
 * Redirect URI rules of the built-in authorization server (OAuth 2.1, RFC 8252 for native
 * apps):
 * - `https:` on any host;
 * - `http:` only on the loopback interface (`localhost`, `127.0.0.1`, `[::1]`);
 * - private-use schemes in reverse-domain form (a dot in the scheme, e.g. `com.example.app:`);
 * - never a fragment, user info, or any other scheme (`javascript:`, `data:`, `file:`…).
 */

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const PRIVATE_SCHEME = /^[a-z][a-z0-9+-]*(\.[a-z0-9+-]+)+:$/
export const MAX_REDIRECT_URI_LENGTH = 2000

function parse(value: string): URL | null {
  if (value.length === 0 || value.length > MAX_REDIRECT_URI_LENGTH) return null
  try {
    return new URL(value)
  } catch {
    return null
  }
}

function isLoopbackHttp(url: URL): boolean {
  return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)
}

/** Whether `value` may be registered as a redirect URI. */
export function isAllowedRedirectUri(value: string): boolean {
  const url = parse(value)
  if (!url) return false
  if (url.hash !== '' || value.includes('#')) return false
  if (url.username !== '' || url.password !== '') return false
  if (url.protocol === 'https:') return url.hostname !== ''
  if (url.protocol === 'http:') return isLoopbackHttp(url)
  return PRIVATE_SCHEME.test(url.protocol)
}

/**
 * Whether `requested` matches one of the `registered` redirect URIs: exactly, or, for
 * loopback `http:` URIs, with any port (RFC 8252 §7.3: native apps pick a free port).
 */
export function matchesRedirectUri(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) return true
  const url = parse(requested)
  if (!url || !isLoopbackHttp(url) || url.hash !== '') return false
  return registered.some((candidate) => {
    const allowed = parse(candidate)
    return (
      allowed !== null &&
      isLoopbackHttp(allowed) &&
      allowed.hostname === url.hostname &&
      allowed.pathname === url.pathname &&
      allowed.search === url.search
    )
  })
}
