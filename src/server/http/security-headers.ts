import type { ServerResponse } from 'node:http'

/**
 * Content-Security-Policy of the app: the same as the desktop renderer
 * (`src/renderer/index.html`), plus the WebSocket origins (one per allowed origin),
 * `frame-ancestors 'none'` and `form-action 'self'`. GridFS images and media come from the
 * same origin (`/api/gridfs/<token>`), so `img-src` / `media-src` lack the desktop's
 * `mongrove-media:` scheme.
 */
export function appCsp(allowedOrigins: Iterable<string>): string {
  const wsOrigins = [...allowedOrigins].map((origin) => origin.replace(/^http/, 'ws')).join(' ')
  return [
    "default-src 'self'",
    "script-src 'self'",
    // The Monaco editor worker of the SmartShell (a bundled file).
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    // GridFS audio and video playback (features/gridfs.md).
    "media-src 'self'",
    "font-src 'self' data:",
    `connect-src 'self' ${wsOrigins}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ')
}

/** CSP of the server's own pages (sign-in): no script at all, inline styles only. */
export const PAGE_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join('; ')

/**
 * `Strict-Transport-Security` of a server reached over HTTPS: one year, this host only (no
 * `includeSubDomains`, which would affect other services of the domain).
 */
export const HSTS_HEADER = 'max-age=31536000'

/**
 * `Permissions-Policy`: browser features the app never uses are turned off for every
 * frame; the clipboard (copy and paste of documents) stays allowed for the app itself.
 */
export const PERMISSIONS_POLICY = [
  'accelerometer=()',
  'camera=()',
  'display-capture=()',
  'geolocation=()',
  'gyroscope=()',
  'hid=()',
  'magnetometer=()',
  'microphone=()',
  'midi=()',
  'payment=()',
  'serial=()',
  'usb=()',
  'xr-spatial-tracking=()',
  'clipboard-read=(self)',
  'clipboard-write=(self)'
].join(', ')

/** Headers on every response. */
export function setSecurityHeaders(response: ServerResponse, csp: string): void {
  response.setHeader('Content-Security-Policy', csp)
  response.setHeader('X-Content-Type-Options', 'nosniff')
  // Not `no-referrer`: browsers would then send `Origin: null` on form posts, which the
  // same-origin check refuses.
  response.setHeader('Referrer-Policy', 'same-origin')
  response.setHeader('X-Frame-Options', 'DENY')
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  response.setHeader('Permissions-Policy', PERMISSIONS_POLICY)
}
