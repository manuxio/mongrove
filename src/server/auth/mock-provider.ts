import type { ServerResponse } from 'node:http'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { LanguageCode } from '@shared/locales/languages'
import { MAX_PROVIDER_NAME_LENGTH, MAX_SIGN_IN_GROUP_VALUES } from '@shared/types/auth'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_SUB_LENGTH, type MockUser } from '../config'
import { BodyTooLargeError, RETURN_TO_PARAM, readBody } from '../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../http/security-headers'
import type { AuthIdentity, AuthProvider, AuthRequest, SignInResult } from './auth-provider'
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
  /** Admin groups: test users in one of them are labelled as admins too. */
  adminGroups?: ReadonlySet<string>
  next: string
  error?: LoginPageError
  /** Values to put back in the free form after an error. */
  values?: { sub?: string; name?: string; email?: string; groups?: string }
}

/** Longest accepted "Groups" field. */
export const MAX_GROUPS_FIELD_LENGTH = 8 * 1024

/**
 * Parses the "Groups" field of the free form into the simulated claim values: separated by
 * commas, or by semicolons when there is one (so a value can contain commas, like an LDAP
 * DN). Values are any strings, passed on as they are (trimmed, without duplicates).
 * Undefined when empty, null when a value is too long or there are too many. The OIDC
 * provider parses its claim following the `MONGROVE_OIDC_GROUPS_*` settings instead
 * (`oidc-groups.ts`).
 */
export function parseGroupsField(value: string | undefined): string[] | null | undefined {
  if (value === undefined) return undefined
  const values = value
    .split(value.includes(';') ? ';' : ',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (values.length === 0) return undefined
  const unique = [...new Set(values)]
  if (
    unique.length > MAX_SIGN_IN_GROUP_VALUES ||
    unique.some((entry) => entry.length > MAX_PROVIDER_NAME_LENGTH)
  ) {
    return null
  }
  return unique.sort()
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
.hint { color: var(--muted); font-size: 12px; margin: 4px 0 0; }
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
      const isAdmin =
        options.admins.has(user.sub) ||
        (user.groups ?? []).some((id) => options.adminGroups?.has(id) === true)
      const admin = isAdmin ? `<span class="badge">${text('login.admin')}</span>` : ''
      const parts = [user.sub]
      if (user.email) parts.push(user.email)
      if (user.groups && user.groups.length > 0) {
        // Values may contain commas (LDAP DNs): then they are separated by semicolons.
        const separator = user.groups.some((g) => g.includes(',')) ? '; ' : ', '
        parts.push(t('login.userGroups', { groups: user.groups.join(separator) }))
      }
      const meta = escapeHtml(parts.join(' · '))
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
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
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
<label for="groups">${text('login.groups')}</label>
<input id="groups" name="groups" maxlength="${MAX_GROUPS_FIELD_LENGTH}" autocomplete="off" spellcheck="false" aria-describedby="groups-hint" value="${escapeHtml(values.groups ?? '')}">
<p class="hint" id="groups-hint">${text('login.groupsHint')}</p>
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
    private readonly admins: ReadonlySet<string>,
    private readonly adminGroups: ReadonlySet<string> = new Set()
  ) {}

  start({ response, language, next }: AuthRequest): Promise<void> {
    sendLoginPage(response, 200, {
      language,
      users: this.users,
      admins: this.admins,
      adminGroups: this.adminGroups,
      next
    })
    return Promise.resolve()
  }

  refuse(response: ServerResponse, language: LanguageCode): void {
    sendLoginPage(response, 403, {
      language,
      users: this.users,
      admins: this.admins,
      adminGroups: this.adminGroups,
      next: '/',
      error: 'badOrigin'
    })
  }

  async complete({ request, response, language, next }: AuthRequest): Promise<SignInResult | null> {
    const page = (
      status: number,
      error: LoginPageError,
      values?: LoginPageOptions['values']
    ): null => {
      const options: LoginPageOptions = {
        language,
        users: this.users,
        admins: this.admins,
        adminGroups: this.adminGroups,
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
    const groupsText = field(form, 'groups', MAX_GROUPS_FIELD_LENGTH)
    const groups = groupsText === null ? null : parseGroupsField(groupsText)
    if (!sub || name === null || email === null || groups === null) {
      const values: LoginPageOptions['values'] = {}
      if (sub) values.sub = sub
      if (name) values.name = name
      if (email) values.email = email
      if (groupsText) values.groups = groupsText
      return page(400, 'invalid', values)
    }
    const known = this.users.find((user) => user.sub === sub)
    const identity: AuthIdentity = { sub, name: name ?? known?.name ?? sub }
    const mail = email ?? known?.email
    if (mail !== undefined) identity.email = mail
    // The free field wins over the configured claim of a test user.
    const claim = groups ?? known?.groups
    if (claim !== undefined && claim.length > 0) identity.groups = [...claim]
    return { identity, next }
  }
}
