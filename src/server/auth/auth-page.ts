import type { ServerResponse } from 'node:http'
import type { LanguageCode } from '@shared/locales/languages'
import { PAGE_CSP, setSecurityHeaders } from '../http/security-headers'
import { serverI18n } from './language'
import { escapeHtml } from './mock-provider'

const STYLE = `
:root { color-scheme: light dark; --bg: #f6f7f8; --card: #fff; --fg: #1c2024; --muted: #60646c;
  --line: #d9dce0; --accent: #1e8449; --err: #b42318; }
@media (prefers-color-scheme: dark) { :root { --bg: #111315; --card: #1b1e21; --fg: #e6e8eb;
  --muted: #9ba1a6; --line: #30353a; --accent: #3fb46b; --err: #ff8a80; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  background: var(--bg); color: var(--fg); }
main { max-width: 440px; margin: 48px auto; padding: 0 16px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 20px; }
h1 { font-size: 18px; margin: 0 0 12px; }
p { margin: 8px 0; }
.error { color: var(--err); }
.actions { margin-top: 20px; }
.button { display: inline-block; background: var(--accent); color: #fff; border-radius: 6px;
  padding: 8px 16px; font-weight: 600; text-decoration: none; }
.button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
`

/** Errors of the OpenID Connect sign-in, shown on the sign-in error page. */
export type OidcSignInError = 'denied' | 'expired' | 'invalid' | 'unavailable' | 'badOrigin'

export interface AuthPageOptions {
  language: LanguageCode
  /** Keys in the `auth` namespace. */
  titleKey: string
  messageKey: string
  isError?: boolean
  /** A link button (local path or the provider's URL) and its label key. */
  action?: { href: string; labelKey: string }
  /** Navigates to the action's link at once (`<meta http-equiv="refresh">`, no script). */
  autoFollow?: boolean
}

/** A small self-contained page of the sign-in flow: no script (CSP `default-src 'none'`). */
export function renderAuthPage(options: AuthPageOptions): string {
  const t = serverI18n(options.language).getFixedT(options.language, 'auth')
  const text = (key: string): string => escapeHtml(t(key))
  const href = options.action ? escapeHtml(options.action.href) : ''
  const refresh =
    options.action && options.autoFollow
      ? `<meta http-equiv="refresh" content="0;url=${href}">\n`
      : ''
  const action = options.action
    ? `<p class="actions"><a class="button" href="${href}">${text(options.action.labelKey)}</a></p>`
    : ''
  const role = options.isError ? ' role="alert"' : ''
  return `<!doctype html>
<html lang="${options.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
${refresh}<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<title>${text('login.pageTitle')}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<div class="card">
<h1>${text(options.titleKey)}</h1>
<p${options.isError ? ' class="error"' : ''}${role}>${text(options.messageKey)}</p>
${action}
</div>
</main>
</body>
</html>
`
}

export function sendAuthPage(
  response: ServerResponse,
  status: number,
  options: AuthPageOptions
): void {
  const html = renderAuthPage(options)
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(html)
}
