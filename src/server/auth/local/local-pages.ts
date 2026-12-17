/**
 * The server-rendered pages of local sign-in (features/local-auth.md): sign-in, first
 * administrator setup, authenticator code, new password, authenticator setup (QR code as
 * inline SVG), recovery codes and the account page. Self-contained HTML without scripts
 * (CSP `default-src 'none'`); every form posts back to the same origin.
 */
import type { ServerResponse } from 'node:http'
import qrcode from 'qrcode-generator'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { LanguageCode } from '@shared/locales/languages'
import { LOCAL_USERNAME_PATTERN } from '@shared/types/auth'
import { RETURN_TO_PARAM } from '../../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../../http/security-headers'
import { serverI18n } from '../language'
import { escapeHtml } from '../mock-provider'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from './passwords'
import { TOTP_DIGITS, base32Encode } from './totp'

/** The hidden field that names the step a form submits. */
export const STEP_FIELD = 'do'
/** `/auth/login?signin=1`: the sign-in form even while the administrator setup is pending. */
export const SIGN_IN_PARAM = 'signin'

export type LocalPageError =
  | 'invalid'
  | 'wrongCode'
  | 'wrongPassword'
  | 'locked'
  | 'disabled'
  | 'expired'
  | 'wrongSetupCode'
  | 'setupCodeReplaced'
  | 'mismatch'
  | 'tooShort'
  | 'tooLong'
  | 'sameAsUsername'
  | 'common'
  | 'pendingExpired'
  | 'badOrigin'
  | 'tooLarge'

export type AccountNotice = 'passwordChanged' | 'authenticatorChanged' | 'recoveryChanged'

const STYLE = `
:root { color-scheme: light dark; --bg: #f6f7f8; --card: #fff; --fg: #1c2024; --muted: #60646c;
  --line: #d9dce0; --accent: #1e8449; --ok-bg: #e3f4ea; --ok-fg: #14532d; --err: #b42318; }
@media (prefers-color-scheme: dark) { :root { --bg: #111315; --card: #1b1e21; --fg: #e6e8eb;
  --muted: #9ba1a6; --line: #30353a; --accent: #3fb46b; --ok-bg: #12301f; --ok-fg: #a7e3bd;
  --err: #ff8a80; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  background: var(--bg); color: var(--fg); }
main { max-width: 460px; margin: 48px auto; padding: 0 16px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 8px;
  padding: 20px; margin-bottom: 16px; }
h1 { font-size: 18px; margin: 0 0 12px; }
h2 { font-size: 15px; margin: 0 0 8px; }
p { margin: 8px 0; }
label { display: block; margin: 10px 0 4px; color: var(--muted); font-size: 12px; }
input { width: 100%; font: inherit; padding: 7px 10px; border: 1px solid var(--line);
  border-radius: 6px; background: var(--bg); color: var(--fg); }
input[readonly] { color: var(--muted); }
button { font: inherit; cursor: pointer; }
.submit { margin-top: 14px; background: var(--accent); color: #fff; border: 0;
  border-radius: 6px; padding: 8px 16px; font-weight: 600; }
.secondary { margin-top: 14px; background: transparent; color: var(--fg);
  border: 1px solid var(--line); border-radius: 6px; padding: 7px 14px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.error { color: var(--err); margin: 0 0 12px; }
.notice { background: var(--ok-bg); color: var(--ok-fg); border-radius: 6px; padding: 8px 12px;
  margin: 0 0 12px; }
.hint { color: var(--muted); font-size: 12px; margin: 4px 0 0; }
.muted { color: var(--muted); }
.qr { display: block; width: 220px; height: 220px; margin: 12px auto; background: #fff;
  border-radius: 6px; }
.secret { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 15px;
  letter-spacing: .08em; word-break: break-all; background: var(--bg); border: 1px solid var(--line);
  border-radius: 6px; padding: 8px 10px; }
.codes { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 15px;
  columns: 2; padding: 10px 10px 10px 32px; margin: 8px 0; background: var(--bg);
  border: 1px solid var(--line); border-radius: 6px; }
details { margin-top: 16px; }
summary { cursor: pointer; color: var(--accent); }
a { color: var(--accent); }
`

type Translate = (key: string, values?: Record<string, unknown>) => string

function translator(language: LanguageCode): Translate {
  const t = serverI18n(language).getFixedT(language, 'auth')
  return (key, values) => escapeHtml(values === undefined ? t(key) : t(key, values))
}

/** The form action of the sign-in steps, with the return path. */
export function loginAction(next: string): string {
  return next === '/'
    ? SERVER_HTTP.login
    : `${SERVER_HTTP.login}?${RETURN_TO_PARAM}=${encodeURIComponent(next)}`
}

function layout(language: LanguageCode, title: string, body: string): string {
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
${body}
</main>
</body>
</html>
`
}

function errorLine(t: Translate, error: LocalPageError | undefined): string {
  if (!error) return ''
  const values = { min: MIN_PASSWORD_LENGTH, max: MAX_PASSWORD_LENGTH }
  return `<p class="error" role="alert">${t(`local.error.${error}`, values)}</p>`
}

function stepField(step: string): string {
  return `<input type="hidden" name="${STEP_FIELD}" value="${escapeHtml(step)}">`
}

function newPasswordFields(t: Translate, hintId: string): string {
  return `<label for="password">${t('local.field.newPassword')}</label>
<input id="password" name="password" type="password" required minlength="${MIN_PASSWORD_LENGTH}" maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="new-password" aria-describedby="${hintId}">
<p class="hint" id="${hintId}">${t('local.field.passwordHint', { min: MIN_PASSWORD_LENGTH })}</p>
<label for="confirm">${t('local.field.confirmPassword')}</label>
<input id="confirm" name="confirm" type="password" required maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="new-password">`
}

function codeField(t: Translate, id = 'code'): string {
  return `<label for="${id}">${t('local.field.code')}</label>
<input id="${id}" name="code" required inputmode="numeric" pattern="[0-9 ]{${TOTP_DIGITS},8}" maxlength="8" autocomplete="one-time-code" spellcheck="false">`
}

function cancelForm(t: Translate, action: string): string {
  return `<form method="post" action="${escapeHtml(action)}">${stepField('cancel')}<button class="secondary" type="submit">${t('local.cancel')}</button></form>`
}

export interface SignInPageOptions {
  language: LanguageCode
  next: string
  error?: LocalPageError
  username?: string
  /** The first administrator's setup is pending: offer a link to it. */
  setupPending?: boolean
}

export function renderSignInPage(options: SignInPageOptions): string {
  const t = translator(options.language)
  const action = escapeHtml(loginAction(options.next))
  const setup = options.setupPending
    ? `<p class="hint"><a href="${escapeHtml(loginAction(options.next))}">${t('local.setup.link')}</a></p>`
    : ''
  return layout(
    options.language,
    t('login.pageTitle'),
    `<div class="card">
<h1>${t('login.title')}</h1>
${errorLine(t, options.error)}
<form method="post" action="${action}">
${stepField('signIn')}
<label for="username">${t('local.field.username')}</label>
<input id="username" name="username" required maxlength="64" autocomplete="username" autocapitalize="none" spellcheck="false" value="${escapeHtml(options.username ?? '')}">
<label for="password">${t('local.field.password')}</label>
<input id="password" name="password" type="password" required maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="current-password">
<button class="submit" type="submit">${t('login.submit')}</button>
</form>
${setup}
</div>`
  )
}

export interface SetupPageOptions {
  language: LanguageCode
  next: string
  admin: string
  error?: LocalPageError
  /** Other accounts exist (after a reset): they can still sign in. */
  otherAccounts: boolean
}

export function renderSetupPage(options: SetupPageOptions): string {
  const t = translator(options.language)
  const action = escapeHtml(loginAction(options.next))
  const base = loginAction(options.next)
  const signInHref = `${base}${base.includes('?') ? '&' : '?'}${SIGN_IN_PARAM}=1`
  const signIn = options.otherAccounts
    ? `<p class="hint"><a href="${escapeHtml(signInHref)}">${t('local.setup.otherAccount')}</a></p>`
    : ''
  return layout(
    options.language,
    t('local.setup.pageTitle'),
    `<div class="card">
<h1>${t('local.setup.title')}</h1>
<p class="muted">${t('local.setup.intro')}</p>
${errorLine(t, options.error)}
<form method="post" action="${action}">
${stepField('setup')}
<label for="username">${t('local.field.username')}</label>
<input id="username" name="username" readonly value="${escapeHtml(options.admin)}" autocomplete="username">
<label for="setupCode">${t('local.setup.code')}</label>
<input id="setupCode" name="setupCode" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="setup-code-hint">
<p class="hint" id="setup-code-hint">${t('local.setup.codeHint')}</p>
${newPasswordFields(t, 'password-hint')}
<button class="submit" type="submit">${t('local.continue')}</button>
</form>
${signIn}
</div>`
  )
}

export interface CodePageOptions {
  language: LanguageCode
  next: string
  username: string
  error?: LocalPageError
}

export function renderCodePage(options: CodePageOptions): string {
  const t = translator(options.language)
  const action = escapeHtml(loginAction(options.next))
  return layout(
    options.language,
    t('login.pageTitle'),
    `<div class="card">
<h1>${t('local.code.title')}</h1>
<p class="muted">${t('local.code.intro', { username: options.username })}</p>
${errorLine(t, options.error)}
<form method="post" action="${action}">
${stepField('code')}
${codeField(t)}
<button class="submit" type="submit">${t('login.submit')}</button>
</form>
<details>
<summary>${t('local.code.useRecovery')}</summary>
<form method="post" action="${action}">
${stepField('recovery')}
<label for="recoveryCode">${t('local.field.recoveryCode')}</label>
<input id="recoveryCode" name="recoveryCode" required maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false">
<button class="submit" type="submit">${t('login.submit')}</button>
</form>
</details>
${cancelForm(t, loginAction(options.next))}
</div>`
  )
}

export interface ChangePasswordPageOptions {
  language: LanguageCode
  next: string
  error?: LocalPageError
}

export function renderChangePasswordPage(options: ChangePasswordPageOptions): string {
  const t = translator(options.language)
  const action = escapeHtml(loginAction(options.next))
  return layout(
    options.language,
    t('login.pageTitle'),
    `<div class="card">
<h1>${t('local.changePassword.title')}</h1>
<p class="muted">${t('local.changePassword.intro')}</p>
${errorLine(t, options.error)}
<form method="post" action="${action}">
${stepField('changePassword')}
${newPasswordFields(t, 'password-hint')}
<button class="submit" type="submit">${t('local.continue')}</button>
</form>
${cancelForm(t, loginAction(options.next))}
</div>`
  )
}

/** The QR code of an `otpauth://` URI as an inline SVG (dark modules on white). */
export function qrSvg(text: string, label: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const count = qr.getModuleCount()
  const margin = 4
  const size = count + margin * 2
  let path = ''
  // One rectangle per horizontal run of dark modules.
  for (let row = 0; row < count; row++) {
    let col = 0
    while (col < count) {
      if (!qr.isDark(row, col)) {
        col++
        continue
      }
      let run = 1
      while (col + run < count && qr.isDark(row, col + run)) run++
      path += `M${col + margin} ${row + margin}h${run}v1h-${run}z`
      col += run
    }
  }
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`
}

export interface EnrollPageOptions {
  language: LanguageCode
  /** Where the form posts (sign-in or account page). */
  action: string
  secret: Buffer
  uri: string
  error?: LocalPageError
}

export function renderEnrollPage(options: EnrollPageOptions): string {
  const t = translator(options.language)
  const secret = base32Encode(options.secret).replace(/(.{4})(?=.)/g, '$1 ')
  return layout(
    options.language,
    t('local.enroll.pageTitle'),
    `<div class="card">
<h1>${t('local.enroll.title')}</h1>
<p class="muted">${t('local.enroll.intro')}</p>
${qrSvg(options.uri, t('local.enroll.qrLabel'))}
<p>${t('local.enroll.manual')}</p>
<p class="secret">${escapeHtml(secret)}</p>
${errorLine(t, options.error)}
<form method="post" action="${escapeHtml(options.action)}">
${stepField('enroll')}
${codeField(t)}
<button class="submit" type="submit">${t('local.continue')}</button>
</form>
${cancelForm(t, options.action)}
</div>`
  )
}

export interface RecoveryCodesPageOptions {
  language: LanguageCode
  action: string
  codes: readonly string[]
}

export function renderRecoveryCodesPage(options: RecoveryCodesPageOptions): string {
  const t = translator(options.language)
  const codes = options.codes.map((code) => `<li>${escapeHtml(code)}</li>`).join('')
  return layout(
    options.language,
    t('local.recovery.pageTitle'),
    `<div class="card">
<h1>${t('local.recovery.title')}</h1>
<p class="muted">${t('local.recovery.intro')}</p>
<ol class="codes">${codes}</ol>
<form method="post" action="${escapeHtml(options.action)}">
${stepField('recoverySaved')}
<button class="submit" type="submit">${t('local.recovery.saved')}</button>
</form>
</div>`
  )
}

export interface AccountPageOptions {
  language: LanguageCode
  username: string
  name: string
  remainingRecoveryCodes: number
  notice?: AccountNotice
  /** The form the error belongs to. */
  error?: { form: 'password' | 'authenticator' | 'recovery'; code: LocalPageError }
}

export function renderAccountPage(options: AccountPageOptions): string {
  const t = translator(options.language)
  const action = escapeHtml(SERVER_HTTP.account)
  const errorOf = (form: 'password' | 'authenticator' | 'recovery'): string =>
    options.error?.form === form ? errorLine(t, options.error.code) : ''
  const notice = options.notice
    ? `<p class="notice" role="status">${t(`local.account.notice.${options.notice}`)}</p>`
    : ''
  const currentPassword = (id: string): string =>
    `<label for="${id}">${t('local.field.currentPassword')}</label>
<input id="${id}" name="current" type="password" required maxlength="${MAX_PASSWORD_LENGTH}" autocomplete="current-password">`
  return layout(
    options.language,
    t('local.account.pageTitle'),
    `<div class="card">
<h1>${t('local.account.title')}</h1>
<p class="muted">${t('local.account.signedInAs', { name: options.name, username: options.username })}</p>
${notice}
<p class="row"><a href="/">${t('local.account.back')}</a></p>
</div>
<div class="card">
<h2>${t('local.account.passwordTitle')}</h2>
${errorOf('password')}
<form method="post" action="${action}">
${stepField('changePassword')}
${currentPassword('pw-current')}
${newPasswordFields(t, 'pw-hint')}
<button class="submit" type="submit">${t('local.account.changePassword')}</button>
</form>
</div>
<div class="card">
<h2>${t('local.account.authenticatorTitle')}</h2>
<p class="muted">${t('local.account.authenticatorIntro')}</p>
${errorOf('authenticator')}
<form method="post" action="${action}">
${stepField('newAuthenticator')}
${currentPassword('totp-current')}
${codeField(t, 'totp-code')}
<button class="submit" type="submit">${t('local.account.newAuthenticator')}</button>
</form>
</div>
<div class="card">
<h2>${t('local.account.recoveryTitle')}</h2>
<p class="muted">${t('local.account.recoveryRemaining', { count: options.remainingRecoveryCodes })}</p>
${errorOf('recovery')}
<form method="post" action="${action}">
${stepField('newRecoveryCodes')}
${currentPassword('rc-current')}
${codeField(t, 'rc-code')}
<button class="submit" type="submit">${t('local.account.newRecoveryCodes')}</button>
</form>
</div>`
  )
}

export function sendHtml(response: ServerResponse, status: number, html: string): void {
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = status
  response.setHeader('Content-Type', 'text/html; charset=utf-8')
  response.setHeader('Cache-Control', 'no-store')
  response.end(html)
}

/** Lowercased username from a form, or null when it cannot be one. */
export function usernameFrom(value: string | null): string | null {
  const username = value?.trim().toLowerCase() ?? ''
  return LOCAL_USERNAME_PATTERN.test(username) ? username : null
}
