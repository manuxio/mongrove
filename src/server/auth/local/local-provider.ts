/**
 * Local sign-in (`MONGROVE_AUTH=local`, features/local-auth.md): username and password, then
 * an authenticator code (or a recovery code); the first administrator's setup with the
 * one-time setup code; forced password change and authenticator setup; the account page.
 *
 * Every step posts to `/auth/login` (or `/auth/account`) with a hidden `do` field. Between
 * steps a pending state is kept in memory (5 minutes) under a random id in an HttpOnly,
 * SameSite=Lax cookie scoped to `/auth/` (`__Secure-` prefixed with Secure cookies); it never
 * carries the password. Steps that succeed redirect (303) to the page's GET, which shows the
 * current step.
 *
 * Order of the steps: password, then the second factor (authenticator or recovery code),
 * then a forced password change; accounts without an authenticator change the temporary
 * password and then set one up. A locked password step always continues to the code page:
 * only the right password with a right code completes it, and the page does not tell which
 * one was wrong.
 */
import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { SERVER_HTTP } from '@shared/server-protocol'
import type { LanguageCode } from '@shared/locales/languages'
import {
  BodyTooLargeError,
  clientAddress,
  cookieOf,
  readBody,
  type TrustedProxies
} from '../../http/request'
import { PAGE_CSP, setSecurityHeaders } from '../../http/security-headers'
import type { AuthIdentity, AuthProvider, AuthRequest, SignInResult } from '../auth-provider'
import { sendAuthPage } from '../auth-page'
import type { SessionStore } from '../session-store'
import {
  SIGN_IN_PARAM,
  STEP_FIELD,
  loginAction,
  renderAccountPage,
  renderChangePasswordPage,
  renderCodePage,
  renderEnrollPage,
  renderRecoveryCodesPage,
  renderSetupPage,
  renderSignInPage,
  sendHtml,
  usernameFrom,
  type AccountNotice,
  type LocalPageError
} from './local-pages'
import type { LocalUserStore } from './local-user-store'
import {
  MAX_PASSWORD_LENGTH,
  generateRecoveryCodes,
  passwordProblem,
  type PasswordHash
} from './passwords'
import { AttemptWindow, type AttemptLimiter } from './rate-limit'
import { SetupCode, type SetupCodeOptions, type SetupCodeSource } from './setup-code'
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp'

export const PENDING_COOKIE = 'mongrove_pending'
/**
 * The pending cookie with Secure cookies. `__Secure-`, not `__Host-`: the cookie is scoped to
 * `/auth/`, and `__Host-` requires `Path=/`.
 */
export const SECURE_PENDING_COOKIE = '__Secure-mongrove_pending'
export const PENDING_TTL_MS = 5 * 60 * 1000
/** Wrong codes that end a pending sign-in. */
export const PENDING_MAX_WRONG_CODES = 3
const MAX_FORM_BYTES = 16 * 1024
const MAX_PENDING = 10_000
const PENDING_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/

type PendingStep = 'code' | 'changePassword' | 'enroll' | 'recoveryCodes'

interface Pending {
  id: string
  /** Sign-in, first administrator setup, or a change on the account page. */
  purpose: 'signIn' | 'setup' | 'account'
  username: string
  step: PendingStep
  next: string
  expiresAt: number
  wrongCodes: number
  /**
   * Sign-in: the password was right. False only after a locked password step with a wrong
   * password: the code step then always fails, without saying why.
   */
  passwordOk?: boolean
  /** Sign-in: the password step was locked (the code page explains how to get in). */
  locked?: boolean
  /** Sign-in: the second factor was verified (a forced password change may follow). */
  secondFactorDone?: boolean
  /** The authenticator being set up. */
  secret?: Buffer
  /** Setup: the step of the first code (saved at the end). */
  usedStep?: number
  /** Setup: the chosen password's hash (saved at the end). Never the password. */
  passwordHash?: PasswordHash
  /** Recovery codes to show once. */
  recoveryCodes?: string[]
  /** Account page: the session the change belongs to, and what to say at the end. */
  sessionId?: string
  notice?: AccountNotice
}

export interface LocalAuthProviderOptions {
  store: LocalUserStore
  sessions: SessionStore
  /** `MONGROVE_LOCAL_ADMIN`. */
  admin: string
  publicUrl: string
  cookieSecure: boolean
  /** Proxies whose `X-Forwarded-For` is trusted for the client's address; null = none. */
  trustedProxies: TrustedProxies | null
  log: (message: string) => void
  now?: () => number
  /** Attempts per client address and window (default 30 in 10 minutes; tests raise it). */
  addressLimit?: { max: number; windowMs: number }
  /**
   * Shared state (several replicas, features/server-replicas.md): the attempt counter per
   * client address and the setup code. Default: in memory.
   */
  limiter?: (limit?: { max: number; windowMs: number }) => AttemptLimiter
  setupCode?: (options: SetupCodeOptions) => SetupCodeSource
}

/** An attempt counted for a client address (`takeAttempt`). */
interface Attempt {
  key: string
  at: number
}

export class LocalAuthProvider implements AuthProvider {
  readonly name = 'local' as const
  private readonly pending = new Map<string, Pending>()
  private readonly attempts: AttemptLimiter
  private readonly now: () => number
  readonly setupCode: SetupCodeSource

  constructor(private readonly options: LocalAuthProviderOptions) {
    this.now = options.now ?? (() => Date.now())
    const limit = options.addressLimit
    this.attempts = options.limiter
      ? options.limiter(limit)
      : limit
        ? new AttemptWindow(limit.max, limit.windowMs)
        : new AttemptWindow()
    const codeOptions: SetupCodeOptions = {
      admin: options.admin,
      loginUrl: `${options.publicUrl}${SERVER_HTTP.login}`,
      log: options.log
    }
    this.setupCode = options.setupCode ? options.setupCode(codeOptions) : new SetupCode(codeOptions)
  }

  private get store(): LocalUserStore {
    return this.options.store
  }

  /** The configured administrator has no password yet (first start, or after a reset). */
  setupPending(): boolean {
    return (this.store.get(this.options.admin)?.passwordHash ?? null) === null
  }

  prepare(): void {
    if (this.setupPending()) this.setupCode.start()
  }

  /** Stops the setup code's log timer. */
  dispose(): void {
    this.setupCode.stop()
  }

  start({ request, response, language, next }: AuthRequest): Promise<void> {
    const pending = this.pendingOf(request, ['signIn', 'setup'])
    if (pending) {
      this.showStep(response, language, pending, 200)
      return Promise.resolve()
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    if (this.setupPending() && url.searchParams.get(SIGN_IN_PARAM) === null) {
      if (!this.setupCode.active) this.setupCode.start()
      this.sendSetup(response, language, next, 200)
    } else {
      this.sendSignIn(response, language, next, 200)
    }
    return Promise.resolve()
  }

  refuse(response: ServerResponse, language: LanguageCode): void {
    this.sendSignIn(response, language, '/', 403, 'badOrigin')
  }

  async complete(auth: AuthRequest): Promise<SignInResult | null> {
    const { request, response, language, next } = auth
    const form = await this.readForm(request)
    if (form === null) {
      this.sendSignIn(response, language, next, 413, 'tooLarge')
      return null
    }
    switch (form.get(STEP_FIELD)) {
      case 'signIn':
        return this.signIn(auth, form)
      case 'setup':
        return this.setup(auth, form)
      case 'code':
      case 'recovery':
        return this.code(auth, form)
      case 'changePassword':
        return this.changePassword(auth, form)
      case 'enroll':
        return this.enroll(auth, form)
      case 'recoverySaved':
        return this.recoverySaved(auth)
      case 'cancel': {
        this.drop(request, response)
        redirect(response, loginAction(next))
        return null
      }
      default:
        this.sendSignIn(response, language, next, 400, 'pendingExpired')
        return null
    }
  }

  // ---- sign-in steps

  private async signIn(
    { request, response, language, next }: AuthRequest,
    form: URLSearchParams
  ): Promise<null> {
    this.drop(request, response)
    const typed = form.get('username') ?? ''
    const username = usernameFrom(typed)
    const values = typed.length <= 64 ? typed.trim() : ''
    const attempt = await this.takeAttempt(request)
    if (!attempt) {
      this.sendSignIn(response, language, next, 429, 'locked', values)
      return null
    }
    const password = (form.get('password') ?? '').slice(0, MAX_PASSWORD_LENGTH)
    // An impossible username is still checked (against the dummy hash) for constant timing.
    const result = await this.store.checkPassword(username ?? '', password)
    if (!result.ok && result.reason === 'locked') {
      // Only a second factor gets past a locked password step, whatever the password was.
      const pending = this.create(response, {
        purpose: 'signIn',
        username: username ?? '',
        step: 'code',
        next
      })
      pending.passwordOk = result.passwordOk
      pending.locked = true
      redirect(response, loginAction(next))
      return null
    }
    if (!result.ok) {
      const status = { invalid: 401, disabled: 403, expired: 403 }[result.reason]
      this.sendSignIn(response, language, next, status, result.reason, values)
      return null
    }
    await this.giveBack(attempt)
    const user = result.user
    // The second factor first; a forced password change comes after it.
    const step: PendingStep =
      user.totpSecret !== null ? 'code' : user.mustChangePassword ? 'changePassword' : 'enroll'
    const pending = this.create(response, {
      purpose: 'signIn',
      username: user.username,
      step,
      next
    })
    pending.passwordOk = true
    if (step === 'enroll') pending.secret = generateTotpSecret()
    redirect(response, loginAction(next))
    return null
  }

  private async setup(
    { request, response, language, next }: AuthRequest,
    form: URLSearchParams
  ): Promise<null> {
    this.drop(request, response)
    if (!this.setupPending()) {
      redirect(response, loginAction(next))
      return null
    }
    const attempt = await this.takeAttempt(request)
    if (!attempt) {
      this.sendSetup(response, language, next, 429, 'locked')
      return null
    }
    if (!this.setupCode.active) this.setupCode.start()
    const check = await this.setupCode.check(form.get('setupCode') ?? '')
    if (check !== 'ok') {
      this.sendSetup(response, language, next, 401, 'wrongSetupCode')
      return null
    }
    await this.giveBack(attempt)
    const problem = newPasswordProblem(form, this.options.admin)
    if (problem) {
      this.sendSetup(response, language, next, 400, problem)
      return null
    }
    const passwordHash = await this.store.hash(form.get('password') ?? '')
    const pending = this.create(response, {
      purpose: 'setup',
      username: this.options.admin,
      step: 'enroll',
      next
    })
    pending.secret = generateTotpSecret()
    pending.passwordHash = passwordHash
    redirect(response, loginAction(next))
    return null
  }

  private async code(
    { request, response, language, next }: AuthRequest,
    form: URLSearchParams
  ): Promise<SignInResult | null> {
    const pending = this.requirePending(request, response, language, next, ['signIn'], 'code')
    if (!pending) return null
    const attempt = await this.takeAttempt(request)
    if (!attempt) {
      this.showStep(response, language, pending, 429, 'locked')
      return null
    }
    const recovery = form.get(STEP_FIELD) === 'recovery'
    const result =
      pending.passwordOk !== true
        ? // A wrong password behind a locked step: the same work and answer as a wrong code.
          await this.store.failNothing()
        : recovery
          ? await this.store.useRecoveryCode(pending.username, form.get('recoveryCode') ?? '')
          : await this.store.checkCode(pending.username, form.get('code') ?? '')
    if (result === 'locked') {
      this.drop(request, response)
      this.sendSignIn(response, language, pending.next, 429, 'locked')
      return null
    }
    if (result === 'invalid') {
      if (pending.locked) {
        // Locked: one try per password, so a mistyped password is not mistaken for a code.
        this.drop(request, response)
        this.sendSignIn(response, language, pending.next, 401, 'lockedUseCode')
        return null
      }
      return this.wrongCode(request, response, language, pending)
    }
    await this.giveBack(attempt)
    if (recovery) {
      const left = this.store.get(pending.username)?.recoveryCodes.length ?? 0
      this.options.log(`[auth] ${pending.username} signed in with a recovery code (${left} left)`)
    }
    pending.secondFactorDone = true
    const user = this.store.get(pending.username)
    // A temporary password (reset by an admin): changed now, after the second factor.
    if (user?.mustChangePassword === true && !user.disabled) {
      pending.step = 'changePassword'
      pending.wrongCodes = 0
      this.refresh(pending)
      redirect(response, loginAction(pending.next))
      return null
    }
    return this.finish(request, response, language, pending)
  }

  private async changePassword(
    { request, response, language, next }: AuthRequest,
    form: URLSearchParams
  ): Promise<SignInResult | null> {
    const pending = this.requirePending(
      request,
      response,
      language,
      next,
      ['signIn'],
      'changePassword'
    )
    if (!pending) return null
    const problem = newPasswordProblem(form, pending.username)
    if (problem) {
      this.showStep(response, language, pending, 400, problem)
      return null
    }
    await this.store.setPassword(pending.username, form.get('password') ?? '')
    await this.options.sessions.endSessionsOf(pending.username)
    // The second factor was checked before the change: done.
    if (pending.secondFactorDone === true) return this.finish(request, response, language, pending)
    const user = this.store.get(pending.username)
    if (user?.totpSecret === null) {
      pending.step = 'enroll'
      pending.secret = generateTotpSecret()
    } else {
      pending.step = 'code'
    }
    this.refresh(pending)
    redirect(response, loginAction(pending.next))
    return null
  }

  private async enroll(
    { request, response, language, next }: AuthRequest,
    form: URLSearchParams
  ): Promise<null> {
    const pending = this.requirePending(
      request,
      response,
      language,
      next,
      ['signIn', 'setup'],
      'enroll'
    )
    if (!pending?.secret) return null
    const attempt = await this.takeAttempt(request)
    if (!attempt) {
      this.showStep(response, language, pending, 429, 'locked')
      return null
    }
    if (pending.purpose !== 'setup' && this.store.isCodeLocked(pending.username)) {
      this.drop(request, response)
      this.sendSignIn(response, language, pending.next, 429, 'locked')
      return null
    }
    const step = verifyTotp(pending.secret, form.get('code') ?? '', this.now())
    if (step === null) return this.wrongCode(request, response, language, pending)
    await this.giveBack(attempt)
    const codes = generateRecoveryCodes()
    if (pending.purpose === 'setup') {
      pending.usedStep = step
    } else {
      await this.store.setAuthenticator(pending.username, pending.secret, step, codes)
      await this.options.sessions.endSessionsOf(pending.username)
      delete pending.secret
    }
    pending.recoveryCodes = codes
    pending.step = 'recoveryCodes'
    pending.wrongCodes = 0
    this.refresh(pending)
    redirect(response, loginAction(pending.next))
    return null
  }

  private async recoverySaved({
    request,
    response,
    language,
    next
  }: AuthRequest): Promise<SignInResult | null> {
    const pending = this.requirePending(
      request,
      response,
      language,
      next,
      ['signIn', 'setup'],
      'recoveryCodes'
    )
    if (!pending) return null
    if (pending.purpose === 'setup') {
      const { secret, passwordHash, usedStep, recoveryCodes } = pending
      if (
        !this.setupPending() ||
        !secret ||
        !passwordHash ||
        usedStep === undefined ||
        !recoveryCodes
      ) {
        this.drop(request, response)
        this.sendSignIn(response, language, pending.next, 400, 'pendingExpired')
        return null
      }
      await this.store.completeSetup(pending.username, {
        passwordHash,
        secret,
        usedStep,
        recoveryCodes
      })
      await this.setupCode.invalidate()
      this.options.log(`[auth] first administrator "${pending.username}" is set up`)
    }
    return this.finish(request, response, language, pending)
  }

  private async finish(
    request: IncomingMessage,
    response: ServerResponse,
    language: LanguageCode,
    pending: Pending
  ): Promise<SignInResult | null> {
    this.drop(request, response)
    const user = this.store.get(pending.username)
    if (!user) {
      this.sendSignIn(response, language, pending.next, 400, 'pendingExpired')
      return null
    }
    // Disabled by an admin meanwhile.
    if (user.disabled) {
      this.sendSignIn(response, language, pending.next, 403, 'disabled')
      return null
    }
    await this.store.recordSuccess(user.username)
    const identity: AuthIdentity = { sub: user.username, name: user.name }
    if (user.email !== undefined) identity.email = user.email
    return { identity, next: pending.next }
  }

  /** A wrong code: the third one ends the pending state. Also counts towards the lockout. */
  private async wrongCode(
    request: IncomingMessage,
    response: ServerResponse,
    language: LanguageCode,
    pending: Pending
  ): Promise<null> {
    pending.wrongCodes++
    // Enrollment codes are checked against the pending secret: count them for the account.
    const locked =
      pending.step === 'enroll' && pending.purpose !== 'setup'
        ? await this.store.recordCodeFailure(pending.username)
        : this.store.isCodeLocked(pending.username)
    if (locked || pending.wrongCodes >= PENDING_MAX_WRONG_CODES) {
      this.drop(request, response)
      const error = locked ? 'locked' : 'wrongCode'
      const status = locked ? 429 : 401
      if (pending.purpose === 'setup')
        this.sendSetup(response, language, pending.next, status, error)
      else this.sendSignIn(response, language, pending.next, status, error)
      return null
    }
    this.showStep(response, language, pending, 401, 'wrongCode')
    return null
  }

  // ---- account page (`/auth/account`)

  /** `GET` / `POST /auth/account` (the server checked the origin of a POST). */
  async handleAccount(
    request: IncomingMessage,
    response: ServerResponse,
    language: LanguageCode
  ): Promise<void> {
    const session = await this.options.sessions.touch(this.options.sessions.idOf(request))
    if (!session) return redirect(response, SERVER_HTTP.login)
    const sub = session.user.sub
    const user = this.store.get(sub)
    if (!user || user.passwordHash === null) {
      return sendAuthPage(response, 404, {
        language,
        titleKey: 'local.account.unavailableTitle',
        messageKey: 'local.account.unavailable',
        isError: true,
        action: { href: '/', labelKey: 'local.account.back' }
      })
    }
    const pending = this.pendingOf(request, ['account'])
    const mine = pending?.sessionId === session.id ? pending : undefined

    const page = (status: number, extra: Partial<Parameters<typeof renderAccountPage>[0]>): void =>
      sendHtml(
        response,
        status,
        renderAccountPage({
          language,
          username: sub,
          name: user.name,
          remainingRecoveryCodes: this.store.get(sub)?.recoveryCodes.length ?? 0,
          ...extra
        })
      )

    if (request.method !== 'POST') {
      if (mine) return this.showStep(response, language, mine, 200)
      const done = new URL(request.url ?? '/', 'http://localhost').searchParams.get('done')
      const notice = (['passwordChanged', 'authenticatorChanged', 'recoveryChanged'] as const).find(
        (candidate) => candidate === done
      )
      return page(200, notice ? { notice } : {})
    }

    const form = await this.readForm(request)
    if (form === null) return page(413, { error: { form: 'password', code: 'tooLarge' } })
    const step = form.get(STEP_FIELD)

    if (step === 'cancel' || step === 'recoverySaved') {
      this.drop(request, response)
      const notice = step === 'recoverySaved' ? mine?.notice : undefined
      return redirect(
        response,
        notice ? `${SERVER_HTTP.account}?done=${notice}` : SERVER_HTTP.account
      )
    }

    if (step === 'enroll') {
      if (!mine || mine.step !== 'enroll' || !mine.secret) {
        this.drop(request, response)
        return page(400, { error: { form: 'authenticator', code: 'pendingExpired' } })
      }
      const attempt = await this.takeAttempt(request)
      if (!attempt) return this.showStep(response, language, mine, 429, 'locked')
      const used = verifyTotp(mine.secret, form.get('code') ?? '', this.now())
      if (used === null) {
        mine.wrongCodes++
        const locked = await this.store.recordCodeFailure(sub)
        if (locked || mine.wrongCodes >= PENDING_MAX_WRONG_CODES) {
          this.drop(request, response)
          return page(locked ? 429 : 401, {
            error: { form: 'authenticator', code: locked ? 'locked' : 'wrongCode' }
          })
        }
        return this.showStep(response, language, mine, 401, 'wrongCode')
      }
      await this.giveBack(attempt)
      const codes = generateRecoveryCodes()
      await this.store.setAuthenticator(sub, mine.secret, used, codes)
      await this.options.sessions.endSessionsOf(sub, session.id)
      this.options.log(`[auth] ${sub} set up a new authenticator`)
      delete mine.secret
      mine.step = 'recoveryCodes'
      mine.recoveryCodes = codes
      mine.notice = 'authenticatorChanged'
      this.refresh(mine)
      return redirect(response, SERVER_HTTP.account)
    }

    const formName =
      step === 'changePassword'
        ? 'password'
        : step === 'newAuthenticator'
          ? 'authenticator'
          : step === 'newRecoveryCodes'
            ? 'recovery'
            : null
    if (formName === null) return page(400, { error: { form: 'password', code: 'pendingExpired' } })
    const attempt = await this.takeAttempt(request)
    if (!attempt) return page(429, { error: { form: formName, code: 'locked' } })

    // Every change asks for the current password; the authenticator ones also for a code.
    const current = await this.store.checkPassword(
      sub,
      (form.get('current') ?? '').slice(0, MAX_PASSWORD_LENGTH)
    )
    if (!current.ok) {
      const code = current.reason === 'locked' ? 'locked' : 'wrongPassword'
      return page(code === 'locked' ? 429 : 401, { error: { form: formName, code } })
    }

    if (formName === 'password') {
      const problem = newPasswordProblem(form, sub)
      if (problem) return page(400, { error: { form: formName, code: problem } })
      await this.store.setPassword(sub, form.get('password') ?? '')
      await this.store.recordSuccess(sub)
      await this.giveBack(attempt)
      await this.options.sessions.endSessionsOf(sub, session.id)
      this.options.log(`[auth] ${sub} changed their password`)
      return redirect(response, `${SERVER_HTTP.account}?done=passwordChanged`)
    }

    const codeCheck = await this.store.checkCode(sub, form.get('code') ?? '')
    if (codeCheck !== 'ok') {
      const code = codeCheck === 'locked' ? 'locked' : 'wrongCode'
      return page(code === 'locked' ? 429 : 401, { error: { form: formName, code } })
    }
    await this.store.recordSuccess(sub)
    await this.giveBack(attempt)
    this.drop(request, response)
    const pendingChange = this.create(response, {
      purpose: 'account',
      username: sub,
      step: formName === 'authenticator' ? 'enroll' : 'recoveryCodes',
      next: '/'
    })
    pendingChange.sessionId = session.id
    if (formName === 'authenticator') {
      pendingChange.secret = generateTotpSecret()
    } else {
      const codes = generateRecoveryCodes()
      await this.store.setRecoveryCodes(sub, codes)
      this.options.log(`[auth] ${sub} generated new recovery codes`)
      pendingChange.recoveryCodes = codes
      pendingChange.notice = 'recoveryChanged'
    }
    return redirect(response, SERVER_HTTP.account)
  }

  // ---- pages

  private showStep(
    response: ServerResponse,
    language: LanguageCode,
    pending: Pending,
    status: number,
    error?: LocalPageError
  ): void {
    const action = pending.purpose === 'account' ? SERVER_HTTP.account : loginAction(pending.next)
    const withError = error ? { error } : {}
    switch (pending.step) {
      case 'code':
        return sendHtml(
          response,
          status,
          renderCodePage({
            language,
            next: pending.next,
            username: pending.username,
            ...(error ? { error } : pending.locked ? { error: 'lockedUseCode' as const } : {})
          })
        )
      case 'changePassword':
        return sendHtml(
          response,
          status,
          renderChangePasswordPage({ language, next: pending.next, ...withError })
        )
      case 'enroll': {
        const secret = pending.secret ?? generateTotpSecret()
        pending.secret = secret
        return sendHtml(
          response,
          status,
          renderEnrollPage({
            language,
            action,
            secret,
            uri: otpauthUri(secret, pending.username),
            ...withError
          })
        )
      }
      case 'recoveryCodes':
        return sendHtml(
          response,
          status,
          renderRecoveryCodesPage({ language, action, codes: pending.recoveryCodes ?? [] })
        )
    }
  }

  private sendSignIn(
    response: ServerResponse,
    language: LanguageCode,
    next: string,
    status: number,
    error?: LocalPageError,
    username?: string
  ): void {
    sendHtml(
      response,
      status,
      renderSignInPage({
        language,
        next,
        setupPending: this.setupPending(),
        ...(error ? { error } : {}),
        ...(username ? { username } : {})
      })
    )
  }

  private sendSetup(
    response: ServerResponse,
    language: LanguageCode,
    next: string,
    status: number,
    error?: LocalPageError
  ): void {
    sendHtml(
      response,
      status,
      renderSetupPage({
        language,
        next,
        admin: this.options.admin,
        otherAccounts: this.store.hasOtherAccounts(this.options.admin),
        ...(error ? { error } : {})
      })
    )
  }

  // ---- pending state

  private create(
    response: ServerResponse,
    fields: Pick<Pending, 'purpose' | 'username' | 'step' | 'next'>
  ): Pending {
    this.sweep()
    const id = randomBytes(32).toString('base64url')
    const pending: Pending = {
      id,
      ...fields,
      expiresAt: this.now() + PENDING_TTL_MS,
      wrongCodes: 0
    }
    this.pending.set(id, pending)
    appendCookie(response, this.pendingCookie(id, Math.floor(PENDING_TTL_MS / 1000)))
    return pending
  }

  /** Another 5 minutes after a step succeeded. */
  private refresh(pending: Pending): void {
    pending.expiresAt = this.now() + PENDING_TTL_MS
  }

  private pendingOf(
    request: IncomingMessage,
    purposes: readonly Pending['purpose'][]
  ): Pending | undefined {
    const id = cookieOf(request, this.pendingCookieName)
    if (id === undefined || !PENDING_ID_PATTERN.test(id)) return undefined
    const pending = this.pending.get(id)
    if (!pending) return undefined
    if (pending.expiresAt <= this.now()) {
      this.pending.delete(id)
      return undefined
    }
    return purposes.includes(pending.purpose) ? pending : undefined
  }

  private requirePending(
    request: IncomingMessage,
    response: ServerResponse,
    language: LanguageCode,
    next: string,
    purposes: readonly Pending['purpose'][],
    step: PendingStep
  ): Pending | null {
    const pending = this.pendingOf(request, purposes)
    if (pending?.step === step) return pending
    this.drop(request, response)
    this.sendSignIn(response, language, next, 400, 'pendingExpired')
    return null
  }

  /** Ends the request's pending state and clears its cookie. */
  private drop(request: IncomingMessage, response: ServerResponse): void {
    const id = cookieOf(request, this.pendingCookieName)
    if (id === undefined) return
    this.pending.delete(id)
    appendCookie(response, this.pendingCookie('', 0))
  }

  private sweep(): void {
    const now = this.now()
    for (const [id, pending] of this.pending) {
      if (pending.expiresAt <= now) this.pending.delete(id)
    }
    // Bounded: the oldest go first.
    while (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value
      if (oldest === undefined) break
      this.pending.delete(oldest)
    }
  }

  private get pendingCookieName(): string {
    return this.options.cookieSecure ? SECURE_PENDING_COOKIE : PENDING_COOKIE
  }

  private pendingCookie(value: string, maxAgeSeconds: number): string {
    const parts = [
      `${this.pendingCookieName}=${value}`,
      'Path=/auth/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAgeSeconds}`
    ]
    if (this.options.cookieSecure) parts.push('Secure')
    return parts.join('; ')
  }

  // ---- helpers

  /** Counts an attempt of the client's address; null when it made too many. */
  private async takeAttempt(request: IncomingMessage): Promise<Attempt | null> {
    const attempt = {
      key: clientAddress(request, this.options.trustedProxies),
      at: this.now()
    }
    return (await this.attempts.take(attempt.key, attempt.at)) ? attempt : null
  }

  /** The attempt succeeded: only failures count towards the address cap. */
  private async giveBack(attempt: Attempt): Promise<void> {
    await this.attempts.release(attempt.key, attempt.at)
  }

  private async readForm(request: IncomingMessage): Promise<URLSearchParams | null> {
    try {
      return new URLSearchParams(await readBody(request, MAX_FORM_BYTES))
    } catch (error) {
      if (error instanceof BodyTooLargeError) return null
      throw error
    }
  }
}

/** Checks the new password and its confirmation. */
function newPasswordProblem(form: URLSearchParams, username: string): LocalPageError | null {
  const password = form.get('password') ?? ''
  const problem = passwordProblem(password, username)
  if (problem) return problem
  return password === (form.get('confirm') ?? '') ? null : 'mismatch'
}

/** Adds a `Set-Cookie` header, keeping those already set. */
export function appendCookie(response: ServerResponse, cookie: string): void {
  const existing = response.getHeader('Set-Cookie')
  const list = Array.isArray(existing) ? existing : typeof existing === 'string' ? [existing] : []
  response.setHeader('Set-Cookie', [...list, cookie])
}

function redirect(response: ServerResponse, location: string): void {
  setSecurityHeaders(response, PAGE_CSP)
  response.statusCode = 303
  response.setHeader('Location', location)
  response.setHeader('Cache-Control', 'no-store')
  response.end()
}
