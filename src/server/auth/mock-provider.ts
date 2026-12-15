import type { ServerResponse } from 'node:http'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { LanguageCode } from '@shared/locales/languages'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_SUB_LENGTH, type MockUser } from '../config'
import { BodyTooLargeError, RETURN_TO_PARAM, readBody } from '../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../http/security-headers'
import type { AuthIdentity, AuthProvider, AuthRequest } from './auth-provider'
import { serverI18n } from './language'

const MAX_FORM_BYTES = 16 * 1024

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export type LoginPageError = 'invalid' | 'badOrigin' | 'tooLarge'

export interface LoginPageOptions {
  language: LanguageCode
  users: readonly MockUser[]
  admins: ReadonlySet<string>
  next: string
  error?: LoginPageError
  /** Values to put back in the free form after an error. */
  values?: { sub?: string; name?: string; email?: string }
}

const STYLE = `
:root { color-scheme: light dark; --bg: #f6f7f8; --card: #fff; --fg: #1c2024; --muted: #60646c;
  --line: #d9dce0; --accent: #1e8449; --warn-bg: #fff4d6; --warn-fg: #6b4e00; --err: #b42318; }
@media (prefers-color-scheme: dark) { :root { --bg: #111315; --card: #1b1e21; --fg: #e6e8eb;
  --muted: #9ba1a6; --line: #30353a; --accent: #3fb46b; --warn-bg: #3a2f10; --warn-fg: #f5d77a;
  --err: #ff8a80; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  background: var(--bg); color: var(--fg); }
main { max-width: 440px; margin: 48px auto; padding: 0 16px; }
.banner { background: var(--warn-bg); color: var(--warn-fg); border-radius: 6px;
  padding: 8px 12px; font-weight: 600; margin-bottom: 16px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 20px; }
h1 { font-size: 18px; margin: 0 0 16px; }
h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted);
  margin: 20px 0 8px; }
form.user { margin: 0 0 8px; }
button { font: inherit; cursor: pointer; }
.user button { width: 100%; text-align: left; background: transparent; color: var(--fg);
  border: 1px solid var(--line); border-radius: 6px; padding: 8px 12px; }
.user button:hover, .user button:focus-visible { border-color: var(--accent); }
.user .meta { display: block; color: var(--muted); font-size: 12px; }
.badge { float: right; font-size: 11px; border: 1px solid var(--accent); color: var(--accent);
  border-radius: 4px; padding: 0 6px; }
label { display: block; margin: 10px 0 4px; color: var(--muted); font-size: 12px; }
input { width: 100%; font: inherit; padding: 7px 10px; border: 1px solid var(--line);
  border-radius: 6px; background: var(--bg); color: var(--fg); }
.submit { margin-top: 14px; background: var(--accent); color: #fff; border: 0;
  border-radius: 6px; padding: 8px 16px; font-weight: 600; }
.error { color: var(--err); margin: 0 0 12px; }
.empty { color: var(--muted); }
`

/** The mock sign-in page: self-contained HTML, no script (CSP `default-src 'none'`). */
export function renderLoginPage(options: LoginPageOptions): string {
  const t = serverI18n(options.language).getFixedT(options.language, 'auth')
  const text = (key: string): string => escapeHtml(t(key))
  // The return path travels in the form's URL, so the server reads it before the body.
  const action = escapeHtml(
    options.next === '/'
      ? SERVER_HTTP.login
      : `${SERVER_HTTP.login}?${RETURN_TO_PARAM}=${encodeURIComponent(options.next)}`
  )

  const users = options.users
    .map((user) => {
      const admin = options.admins.has(user.sub)
        ? `<span class="badge">${text('login.admin')}</span>`
        : ''
      const meta = escapeHtml(user.email ? `${user.sub} · ${user.email}` : user.sub)
      return `<form class="user" method="post" action="${action}">
  <input type="hidden" name="sub" value="${escapeHtml(user.sub)}">
  <button type="submit">${admin}${escapeHtml(user.name)}<span class="meta">${meta}</span></button>
</form>`
    })
    .join('\n')

  const values = options.values ?? {}
  const error = options.error
    ? `<p class="error" role="alert">${text(`login.${options.error}`)}</p>`
    : ''

  return `<!doctype html>
<html lang="${options.language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${text('login.pageTitle')}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<div class="banner" role="note">${text('login.mockBanner')}</div>
<div class="card">
<h1>${text('login.title')}</h1>
${error}
<h2>${text('login.testUsers')}</h2>
${users || `<p class="empty">${text('login.noTestUsers')}</p>`}
<h2>${text('login.otherUser')}</h2>
<form method="post" action="${action}">
<label for="sub">${text('login.sub')}</label>
<input id="sub" name="sub" required maxlength="${MAX_SUB_LENGTH}" autocomplete="username" value="${escapeHtml(values.sub ?? '')}">
<label for="name">${text('login.name')}</label>
<input id="name" name="name" maxlength="${MAX_NAME_LENGTH}" autocomplete="name" value="${escapeHtml(values.name ?? '')}">
<label for="email">${text('login.email')}</label>
<input id="email" name="email" type="email" maxlength="${MAX_EMAIL_LENGTH}" autocomplete="email" value="${escapeHtml(values.email ?? '')}">
<button class="submit" type="submit">${text('login.submit')}</button>
</form>
</div>
</main>
</body>
</html>
`
}

export function sendLoginPage(
  response: ServerResponse,
  status: number,
  options: LoginPageOptions
): void {
  const html = renderLoginPage(options)
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(html)
}

function field(form: URLSearchParams, name: string, max: number): string | null | undefined {
  const value = form.get(name)?.trim()
  if (value === undefined || value === '') return undefined
  return value.length > max ? null : value
}

/**
 * Simulated OAuth2 sign-in (`MONGROVE_AUTH=mock`): a page that lists the configured test
 * users and accepts any `sub`. For development and demos only; the server logs a warning
 * and the page shows a banner.
 */
export class MockAuthProvider implements AuthProvider {
  readonly name = 'mock' as const

  constructor(
    private readonly users: readonly MockUser[],
    private readonly admins: ReadonlySet<string>
  ) {}

  start({ response, language, next }: AuthRequest): Promise<void> {
    sendLoginPage(response, 200, { language, users: this.users, admins: this.admins, next })
    return Promise.resolve()
  }

  async complete({ request, response, language, next }: AuthRequest): Promise<AuthIdentity | null> {
    const page = (
      status: number,
      error: LoginPageError,
      values?: LoginPageOptions['values']
    ): null => {
      const options: LoginPageOptions = {
        language,
        users: this.users,
        admins: this.admins,
        next,
        error
      }
      if (values) options.values = values
      sendLoginPage(response, status, options)
      return null
    }
    let body: string
    try {
      body = await readBody(request, MAX_FORM_BYTES)
    } catch (error) {
      if (error instanceof BodyTooLargeError) return page(413, 'tooLarge')
      throw error
    }
    const form = new URLSearchParams(body)
    const sub = field(form, 'sub', MAX_SUB_LENGTH)
    const name = field(form, 'name', MAX_NAME_LENGTH)
    const email = field(form, 'email', MAX_EMAIL_LENGTH)
    if (!sub || name === null || email === null) {
      const values: LoginPageOptions['values'] = {}
      if (sub) values.sub = sub
      if (name) values.name = name
      if (email) values.email = email
      return page(400, 'invalid', values)
    }
    const known = this.users.find((user) => user.sub === sub)
    const identity: AuthIdentity = { sub, name: name ?? known?.name ?? sub }
    const mail = email ?? known?.email
    if (mail !== undefined) identity.email = mail
    return identity
  }
}
