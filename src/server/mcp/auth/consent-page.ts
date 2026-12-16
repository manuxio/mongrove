import type { ServerResponse } from 'node:http'
import type { LanguageCode } from '@shared/locales/languages'
import { serverI18n } from '../../auth/language'
import { escapeHtml } from '../../auth/mock-provider'
import { PAGE_CSP, setSecurityHeaders } from '../../http/security-headers'

export const AUTHORIZE_PATH = '/oauth/authorize'

const STYLE = `
:root { color-scheme: light dark; --bg: #f6f7f8; --card: #fff; --fg: #1c2024; --muted: #60646c;
  --line: #d9dce0; --accent: #1e8449; --err: #b42318; }
@media (prefers-color-scheme: dark) { :root { --bg: #111315; --card: #1b1e21; --fg: #e6e8eb;
  --muted: #9ba1a6; --line: #30353a; --accent: #3fb46b; --err: #ff8a80; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  background: var(--bg); color: var(--fg); }
main { max-width: 480px; margin: 48px auto; padding: 0 16px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 20px; }
h1 { font-size: 18px; margin: 0 0 4px; overflow-wrap: anywhere; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted);
  margin: 20px 0 8px; }
p { margin: 8px 0; }
.muted { color: var(--muted); font-size: 12px; }
.mono { font-family: ui-monospace, "Cascadia Mono", Menlo, monospace; overflow-wrap: anywhere; }
ul { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 6px; }
li { display: flex; justify-content: space-between; gap: 12px; padding: 8px 12px; }
li + li { border-top: 1px solid var(--line); }
.level { color: var(--muted); white-space: nowrap; }
.empty { color: var(--muted); }
.actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
button { font: inherit; cursor: pointer; border-radius: 6px; padding: 8px 16px; min-height: 32px; }
.deny { background: transparent; color: var(--fg); border: 1px solid var(--line); }
.allow { background: var(--accent); color: #fff; border: 0; font-weight: 600; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.error { color: var(--err); font-weight: 600; }
`

function page(language: LanguageCode, title: string, body: string): string {
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<div class="card">
${body}
</div>
</main>
</body>
</html>
`
}

function send(response: ServerResponse, status: number, html: string, csp = PAGE_CSP): void {
  setSecurityHeaders(response, csp)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(html)
}

export interface ConsentPageOptions {
  language: LanguageCode
  clientName: string
  redirectHost: string
  user: { sub: string; name: string }
  access: { name: string; level: 'read' | 'readwrite' }[]
  /** Id of the pending authorization (also the CSRF token, bound to the session). */
  requestId: string
}

/** The consent page: self-contained HTML, no script (CSP `default-src 'none'`). */
export function renderConsentPage(options: ConsentPageOptions): string {
  const t = serverI18n(options.language).getFixedT(options.language, 'auth')
  const text = (key: string, values?: Record<string, string>): string =>
    escapeHtml(values === undefined ? t(key) : t(key, values))
  const access =
    options.access.length === 0
      ? `<p class="empty">${text('oauth.consent.noAccess')}</p>`
      : `<ul>${options.access
          .map(
            (entry) =>
              `<li><span>${escapeHtml(entry.name)}</span><span class="level">${text(
                entry.level === 'readwrite'
                  ? 'oauth.consent.levelReadwrite'
                  : 'oauth.consent.levelRead'
              )}</span></li>`
          )
          .join('')}</ul>`
  const body = `<h1>${text('oauth.consent.title', { client: options.clientName })}</h1>
<p class="muted">${text('oauth.consent.reported')}</p>
<p>${text('oauth.consent.signedInAs', { name: options.user.name, sub: options.user.sub })}</p>
<p>${text('oauth.consent.intro')}</p>
<h2>${text('oauth.consent.access')}</h2>
${access}
<p class="muted">${text('oauth.consent.redirect', { host: options.redirectHost })}</p>
<p class="muted">${text('oauth.consent.revokeHint')}</p>
<form method="post" action="${AUTHORIZE_PATH}">
<input type="hidden" name="request" value="${escapeHtml(options.requestId)}">
<div class="actions">
<button class="deny" type="submit" name="decision" value="deny">${text('oauth.consent.deny')}</button>
<button class="allow" type="submit" name="decision" value="allow">${text('oauth.consent.allow')}</button>
</div>
</form>`
  return page(options.language, text('oauth.consent.pageTitle'), body)
}

/**
 * CSP of the consent page: browsers apply `form-action` to the redirects that follow the
 * form post too, so the client's redirect origin (or private-use scheme) is allowed.
 */
export function consentCsp(redirectUri: string): string {
  let source = ''
  try {
    const url = new URL(redirectUri)
    source = url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : url.protocol
  } catch {
    // Validated before: never reached.
  }
  return PAGE_CSP.replace("form-action 'self'", `form-action 'self' ${source}`.trimEnd())
}

export function sendConsentPage(
  response: ServerResponse,
  options: ConsentPageOptions & { redirectUri: string }
): void {
  send(response, 200, renderConsentPage(options), consentCsp(options.redirectUri))
}

export type OAuthPageError =
  'invalidClient' | 'invalidRedirect' | 'invalidRequest' | 'expired' | 'badOrigin' | 'disabled'

/** An error page, for errors that must not redirect to the client (unvalidated redirect URI). */
export function renderOAuthErrorPage(language: LanguageCode, error: OAuthPageError): string {
  const t = serverI18n(language).getFixedT(language, 'auth')
  const text = (key: string): string => escapeHtml(t(key))
  const body = `<h1>${text('oauth.error.title')}</h1>
<p class="error" role="alert">${text(`oauth.error.${error}`)}</p>
<p class="muted">${text('oauth.error.close')}</p>`
  return page(language, text('oauth.error.pageTitle'), body)
}

export function sendOAuthErrorPage(
  response: ServerResponse,
  status: number,
  language: LanguageCode,
  error: OAuthPageError
): void {
  send(response, status, renderOAuthErrorPage(language, error))
}
