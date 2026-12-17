/**
 * The one-time setup code of the first local administrator (features/local-auth.md, "First
 * administrator setup"): 12 characters, kept only in memory, printed in the server log at
 * start and every 10 minutes while the setup is pending. Five wrong attempts replace it.
 */
import { randomInt, timingSafeEqual } from 'node:crypto'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const SETUP_CODE_LENGTH = 12
export const SETUP_CODE_MAX_ATTEMPTS = 5
export const SETUP_CODE_LOG_INTERVAL_MS = 10 * 60 * 1000

export type SetupCodeCheck = 'ok' | 'wrong' | 'replaced'

export interface SetupCodeOptions {
  /** The configured administrator's username. */
  admin: string
  /** `<public URL>/auth/login`. */
  loginUrl: string
  log: (message: string) => void
  intervalMs?: number
}

/** Uppercase, without spaces and dashes. */
export function normalizeSetupCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]/g, '')
}

/** A new random code (normalized form). */
export function generateSetupCode(): string {
  let code = ''
  for (let i = 0; i < SETUP_CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)]
  return code
}

/** XXXX-XXXX-XXXX. */
export function formatSetupCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1-')
}

/** Constant-time comparison of a typed code with the expected one (normalized). */
export function setupCodeMatches(input: string, expected: string): boolean {
  const typed = Buffer.from(normalizeSetupCode(input))
  const wanted = Buffer.from(expected)
  return wanted.length > 0 && typed.length === wanted.length && timingSafeEqual(typed, wanted)
}

/** The first administrator's setup code: in memory (`SetupCode`) or shared between replicas. */
export interface SetupCodeSource {
  readonly active: boolean
  start(): void
  /** Stops the log timer (the code may be used again after a restart). */
  stop(): void
  /** The setup completed: the code stops working everywhere. */
  invalidate(): Promise<void>
  check(input: string): SetupCodeCheck | Promise<SetupCodeCheck>
  current(): string
}

export class SetupCode implements SetupCodeSource {
  private code = ''
  private failures = 0
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(private readonly options: SetupCodeOptions) {}

  /** True between `start` and `stop`. */
  get active(): boolean {
    return this.code !== ''
  }

  /** Generates a new code, logs it, and logs it again every 10 minutes until `stop`. */
  start(): void {
    this.replace()
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = setInterval(
      () => this.announce(),
      this.options.intervalMs ?? SETUP_CODE_LOG_INTERVAL_MS
    )
    this.timer.unref()
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer)
    this.timer = undefined
    this.code = ''
    this.failures = 0
  }

  invalidate(): Promise<void> {
    this.stop()
    return Promise.resolve()
  }

  /** Checks a typed code. The fifth wrong one replaces the code (and logs the new one). */
  check(input: string): SetupCodeCheck {
    if (!this.active) return 'wrong'
    if (setupCodeMatches(input, this.code)) return 'ok'
    this.failures++
    if (this.failures >= SETUP_CODE_MAX_ATTEMPTS) {
      this.options.log('[auth] too many wrong setup codes: a new one was generated')
      this.replace()
      return 'replaced'
    }
    return 'wrong'
  }

  /** The current code formatted as XXXX-XXXX-XXXX (tests; the log line). */
  current(): string {
    return formatSetupCode(this.code)
  }

  private replace(): void {
    this.code = generateSetupCode()
    this.failures = 0
    this.announce()
  }

  private announce(): void {
    if (!this.active) return
    this.options.log(
      `[auth] first administrator "${this.options.admin}" is not set up: open ` +
        `${this.options.loginUrl} and use the setup code ${this.current()}`
    )
  }
}
