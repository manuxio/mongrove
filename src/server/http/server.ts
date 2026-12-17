import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, resolve } from 'node:path'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { ServerApp } from '../app'
import type { AuthProvider, SignInResult } from '../auth/auth-provider'
import { sendAuthPage } from '../auth/auth-page'
import { languageFromAcceptLanguage } from '../auth/language'
import { LocalAuthProvider, appendCookie } from '../auth/local/local-provider'
import { MockAuthProvider } from '../auth/mock-provider'
import { OidcAuthProvider } from '../auth/oidc-provider'
import { SESSION_ABSOLUTE_MS } from '../auth/session-store'
import { combineAccess } from '../../main/services/mcp/access'
import { AUTHORIZE_PATH } from '../mcp/auth/consent-page'
import { MCP_PATH, handleOAuthRequest, type OAuthContext } from '../mcp/auth/oauth-routes'
import { createWebSocketEndpoint, type WebSocketEndpoint } from '../ws/ws-server'
import { handleTransferRequest, type TransferRouteContext } from '../transfers/transfer-routes'
import {
  GRIDFS_ROUTE_PREFIX,
  handleGridFsRoute,
  type GridFsRouteDeps
} from '../gridfs/gridfs-routes'
import {
  RETURN_TO_PARAM,
  isSameOrigin,
  requestOrigin,
  safeNextPath,
  trustedProxiesOf
} from './request'
import { HSTS_HEADER, PAGE_CSP, appCsp, setSecurityHeaders } from './security-headers'
import { resolveStaticFile, sendStaticFile } from './static-files'

export interface HttpServerOptions {
  pingIntervalMs?: number
  log?: (message: string) => void
  /** Replaces the provider of `config.auth` (tests). */
  provider?: AuthProvider
}

export interface RunningServer {
  server: Server
  ws: WebSocketEndpoint
  port: number
  /** Stops accepting connections, closes every socket, then the app (Mongo clients…). */
  close(): Promise<void>
}

export function createAuthProvider(
  app: ServerApp,
  log: (message: string) => void = (message) => console.warn(message)
): AuthProvider {
  switch (app.config.auth) {
    case 'mock':
      return new MockAuthProvider(app.config.mockUsers, app.config.admins, app.config.adminGroups)
    case 'oidc': {
      if (!app.config.oidc) throw new Error('MONGROVE_AUTH=oidc without OpenID Connect settings')
      return new OidcAuthProvider({
        config: app.config.oidc,
        cookieSecure: app.config.cookieSecure,
        trustedProxies: trustedProxiesOf(app.config),
        log
      })
    }
    case 'local': {
      if (!app.localUsers || !app.config.local) {
        throw new Error('MONGROVE_AUTH=local without MONGROVE_LOCAL_ADMIN')
      }
      return new LocalAuthProvider({
        store: app.localUsers,
        sessions: app.sessions,
        admin: app.config.local.admin,
        publicUrl: app.config.publicUrl,
        cookieSecure: app.config.cookieSecure,
        trustedProxies: trustedProxiesOf(app.config),
        log,
        // Several replicas: one attempt counter and one setup code for all of them.
        ...(app.state.limiter ? { limiter: app.state.limiter } : {}),
        ...(app.state.setupCode ? { setupCode: app.state.setupCode } : {})
      })
    }
  }
}

function sessionCookie(app: ServerApp, value: string, maxAgeSeconds: number): string {
  const parts = [
    `${app.sessions.cookieName}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ]
  if (app.config.cookieSecure) parts.push('Secure')
  return parts.join('; ')
}

function sendText(response: ServerResponse, status: number, text: string): void {
  if (!response.hasHeader('Content-Security-Policy')) setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/plain; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(text)
}

function redirect(response: ServerResponse, location: string, status = 303): void {
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Location', location)
  response.setHeader('Cache-Control', 'no-store')
  response.end()
}

/**
 * What the OAuth routes need from the app. The consent page's access summary lists the
 * connections the user may use that an admin exposed to MCP, each with the lower of the
 * user's access and the connection's MCP level.
 */
export function oauthContext(app: ServerApp, log: (message: string) => void): OAuthContext {
  return {
    config: app.config,
    sessions: app.sessions,
    credentials: app.credentials,
    isEnabled: () => app.mcpSwitch.enabled,
    accessSummary(sub) {
      return app.connections.store.list().flatMap((config) => {
        const access = combineAccess(config, app.access.accessFor(sub, config.id))
        return access ? [{ name: access.name, level: access.level }] : []
      })
    },
    log
  }
}

/** What the import / export routes need from the app. */
export function transferRouteContext(
  app: ServerApp,
  log: (message: string) => void
): TransferRouteContext {
  return {
    sessions: app.sessions,
    transfers: app.transfers,
    allowedOrigins: app.config.allowedOrigins,
    canImport: (sub) =>
      app.connections.store
        .list()
        .some((config) => app.access.accessFor(sub, config.id) === 'readwrite'),
    log: (message, error) => log(error instanceof Error ? `${message}: ${error.message}` : message)
  }
}

/**
 * True when the data folder is usable, the key loaded and, with a shared state database, the
 * database answers (`/readyz`).
 */
export async function isReady(app: ServerApp): Promise<boolean> {
  if (app.config.secretKey.length !== 32) return false
  try {
    await access(app.config.dataDir, constants.R_OK | constants.W_OK)
  } catch {
    return false
  }
  return app.state.ping()
}

/**
 * The HTTP request handler: health probes, sign-in, the static web renderer (with SPA
 * fallback for signed-in users) and security headers on every response.
 */
export function createRequestHandler(
  app: ServerApp,
  options: HttpServerOptions = {}
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  const log = options.log ?? ((message: string) => console.warn(message))
  const provider = options.provider ?? createAuthProvider(app, log)
  provider.prepare?.()
  const csp = appCsp(app.config.allowedOrigins)
  const oauth = oauthContext(app, log)
  const transferContext = transferRouteContext(app, log)
  const gridFs: GridFsRouteDeps = {
    sessions: app.sessions,
    access: app.access,
    connections: app.connections,
    shared: app.shared,
    users: app.users,
    links: app.gridFsLinks,
    allowedOrigins: app.config.allowedOrigins,
    maxUploadBytes: app.gridFsMaxUploadBytes,
    log
  }
  let warnedOrigin = false
  // HTTPS only: browsers keep using HTTPS for this host (features/server-mode.md).
  const hsts = app.config.cookieSecure || app.config.publicOrigin.startsWith('https:')

  const refuseCrossOrigin = (request: IncomingMessage, response: ServerResponse): void => {
    if (!warnedOrigin) {
      warnedOrigin = true
      const seen = requestOrigin(request, app.config.trustProxy) ?? 'unknown'
      log(
        `[auth] refused a request from another origin (the server is reached as ${seen}). ` +
          'If this is unexpected, check MONGROVE_PUBLIC_URL, MONGROVE_EXTRA_ORIGINS and MONGROVE_TRUST_PROXY.'
      )
    }
    provider.refuse(response, languageFromAcceptLanguage(request.headers['accept-language']))
  }

  /** Opens the session of a completed sign-in and goes on to its return path. */
  const finishSignIn = async (
    request: IncomingMessage,
    response: ServerResponse,
    result: SignInResult
  ): Promise<void> => {
    const { identity, next } = result
    // The claim groups are recorded first: they decide admin status and access.
    await app.access.recordSignIn(identity)
    const user = app.userFor(identity)
    // A new id on every sign-in (no session fixation); the previous session ends.
    await app.sessions.destroy(app.sessions.idOf(request), 'signedOut')
    // Back from the identity provider's pages (or the multi-step local sign-in) to the MCP
    // authorization: ask for consent.
    const consentAfterSignIn = provider.name !== 'mock' && next.split('?')[0] === AUTHORIZE_PATH
    const session = await app.sessions.create(user, identity.groups ?? [], {
      ...(result.idToken === undefined ? {} : { idToken: result.idToken }),
      ...(consentAfterSignIn ? { consentAfterSignIn } : {})
    })
    // The session cookie first; a provider may have set its own (local: the pending state).
    const others = response.getHeader('Set-Cookie')
    response.removeHeader('Set-Cookie')
    appendCookie(response, sessionCookie(app, session.id, Math.floor(SESSION_ABSOLUTE_MS / 1000)))
    for (const cookie of Array.isArray(others) ? others : others ? [String(others)] : []) {
      appendCookie(response, cookie)
    }
    log(`[auth] signed in: ${user.sub}${user.isAdmin ? ' (admin)' : ''}`)
    return redirect(response, next)
  }

  return async (request, response) => {
    if (hsts) response.setHeader('Strict-Transport-Security', HSTS_HEADER)
    const url = new URL(request.url ?? '/', 'http://localhost')
    const path = url.pathname
    const method = request.method ?? 'GET'
    const isRead = method === 'GET' || method === 'HEAD'

    if (path === SERVER_HTTP.healthz) {
      if (!isRead) return sendText(response, 405, 'Method Not Allowed')
      return sendText(response, 200, 'ok')
    }
    if (path === SERVER_HTTP.readyz) {
      if (!isRead) return sendText(response, 405, 'Method Not Allowed')
      return (await isReady(app))
        ? sendText(response, 200, 'ready')
        : sendText(response, 503, 'not ready')
    }

    const language = languageFromAcceptLanguage(request.headers['accept-language'])
    const next = safeNextPath(url.searchParams.get(RETURN_TO_PARAM), app.config.publicOrigin)

    if (path === SERVER_HTTP.login) {
      if (method === 'GET' || method === 'HEAD') {
        return provider.start({ request, response, language, next })
      }
      // The simulated and local sign-ins have forms; OIDC completes on the callback.
      if (method !== 'POST' || provider.name === 'oidc') {
        return sendText(response, 405, 'Method Not Allowed')
      }
      if (!isSameOrigin(request, app.config.allowedOrigins)) {
        return refuseCrossOrigin(request, response)
      }
      const result = await provider.complete({ request, response, language, next })
      if (!result) return
      return finishSignIn(request, response, result)
    }

    if (path === SERVER_HTTP.callback && provider.name === 'oidc') {
      // A top-level GET from the identity provider: no Origin check; `state`, the browser
      // binding cookie, PKCE and the nonce protect it.
      if (method !== 'GET') return sendText(response, 405, 'Method Not Allowed')
      const result = await provider.complete({ request, response, language, next: '/' })
      if (!result) return
      return finishSignIn(request, response, result)
    }

    // Local accounts: password, authenticator and recovery codes (features/local-auth.md).
    if (path === SERVER_HTTP.account && provider instanceof LocalAuthProvider) {
      if (method === 'POST') {
        if (!isSameOrigin(request, app.config.allowedOrigins)) {
          return refuseCrossOrigin(request, response)
        }
      } else if (!isRead) {
        return sendText(response, 405, 'Method Not Allowed')
      }
      return provider.handleAccount(request, response, language)
    }

    if (path === SERVER_HTTP.signedOut) {
      if (!isRead) return sendText(response, 405, 'Method Not Allowed')
      return sendAuthPage(response, 200, {
        language,
        titleKey: 'oidc.signedOutTitle',
        messageKey: 'oidc.signedOutMessage',
        action: { href: SERVER_HTTP.login, labelKey: 'session.signIn' }
      })
    }

    if (path === SERVER_HTTP.logout) {
      if (method !== 'POST') return sendText(response, 405, 'Method Not Allowed')
      if (!isSameOrigin(request, app.config.allowedOrigins)) {
        return refuseCrossOrigin(request, response)
      }
      const sessionId = app.sessions.idOf(request)
      const idToken = (await app.sessions.get(sessionId))?.idToken
      await app.sessions.destroy(sessionId, 'signedOut')
      response.setHeader('Set-Cookie', sessionCookie(app, '', 0))
      const target = await provider.signOutTarget?.(
        idToken === undefined ? { language } : { language, idToken }
      )
      if (target === undefined) return redirect(response, SERVER_HTTP.login)
      if (target.startsWith('/')) return redirect(response, target)
      // The identity provider's end-session endpoint. Not a redirect: the sign-out form's
      // page has `form-action 'self'`, which browsers also apply to the redirects of the
      // form submission; a page that navigates on its own is not affected.
      return sendAuthPage(response, 200, {
        language,
        titleKey: 'oidc.signingOutTitle',
        messageKey: 'oidc.signingOutMessage',
        action: { href: target, labelKey: 'oidc.continue' },
        autoFollow: true
      })
    }

    // Import / export files (features/import-export.md).
    if (await handleTransferRequest(transferContext, request, response, url)) return

    // MCP: the endpoint, then the OAuth authorization server and metadata.
    if (path === MCP_PATH) return app.handleMcp(request, response)
    if (await handleOAuthRequest(oauth, request, response, url)) return

    // GridFS file streaming and uploads (features/gridfs.md).
    if (path.startsWith(GRIDFS_ROUTE_PREFIX)) {
      return handleGridFsRoute(gridFs, request, response, path)
    }

    if (path.startsWith('/api/') || path.startsWith('/auth/')) {
      return sendText(response, 404, 'Not Found')
    }
    if (!isRead) return sendText(response, 405, 'Method Not Allowed')

    setSecurityHeaders(response, csp)
    const file = await resolveStaticFile(app.config.staticDir, path)
    if (file && file.path !== resolve(app.config.staticDir, 'index.html')) {
      return sendStaticFile(request, response, file)
    }
    // Missing assets are 404s; everything else is a page of the app (SPA fallback).
    if (!file && (path.startsWith('/assets/') || extname(path) !== '')) {
      return sendText(response, 404, 'Not Found')
    }
    if (!(await app.sessions.touch(app.sessions.idOf(request)))) {
      const target = `${path}${url.search}`
      return redirect(
        response,
        target === '/'
          ? SERVER_HTTP.login
          : `${SERVER_HTTP.login}?${RETURN_TO_PARAM}=${encodeURIComponent(safeNextPath(target, app.config.publicOrigin))}`,
        302
      )
    }
    const index = await resolveStaticFile(app.config.staticDir, '/index.html')
    if (!index)
      return sendText(response, 500, 'The web interface is not built (npm run build:server)')
    index.cacheControl = 'no-store'
    return sendStaticFile(request, response, index)
  }
}

/** Starts the HTTP + WebSocket server on `port` (0 = a random free port). */
export async function startHttpServer(
  app: ServerApp,
  port: number,
  options: HttpServerOptions = {}
): Promise<RunningServer> {
  const handle = createRequestHandler(app, options)
  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      console.error('[http] request failed', error)
      if (!response.headersSent) sendText(response, 500, 'Internal Server Error')
      else response.destroy()
    })
  })
  const ws = createWebSocketEndpoint(
    app,
    options.pingIntervalMs === undefined ? {} : { pingIntervalMs: options.pingIntervalMs }
  )
  server.on('upgrade', (request, socket, head) => ws.handleUpgrade(request, socket, head))

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address() as AddressInfo

  let closing: Promise<void> | undefined
  return {
    server,
    ws,
    port: address.port,
    close() {
      closing ??= (async () => {
        const closed = new Promise<void>((resolve) => server.close(() => resolve()))
        ws.close()
        await app.close()
        server.closeAllConnections()
        await closed
      })()
      return closing
    }
  }
}
