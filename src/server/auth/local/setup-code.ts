/**
 * The one-time setup code of the first local administrator (features/local-auth.md, "First
 * administrator setup"): 12 characters, kept only in memory, printed in the server log at
 * start and every 10 minutes while the setup is pending. Wrong attempts do not replace it
 * (that would let anybody keep the administrator from setting up): with 32^12 possible codes
 * and the per-address cap on attempts, guessing is out of reach. Every fifth wrong attempt is
 * logged.
 */
import { randomInt, timingSafeEqual } from 'node:crypto'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const SETUP_CODE_LENGTH = 12
/** Every this many wrong codes, a warning is logged. */
export const SETUP_CODE_WARN_EVERY = 5
export const SETUP_CODE_LOG_INTERVAL_MS = 10 * 60 * 1000

export type SetupCodeCheck = 'ok' | 'wrong'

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

/** Logs that the setup code was mistyped `failures` times (the code is not shown). */
export function warnWrongCodes(options: SetupCodeOptions, failures: number): void {
  options.log(
    `[auth] ${failures} wrong setup codes so far for "${options.admin}"; the code stays the same`
  )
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

  /** Checks a typed code (a wrong one never replaces it). */
  check(input: string): SetupCodeCheck {
    if (!this.active) return 'wrong'
    if (setupCodeMatches(input, this.code)) return 'ok'
    this.failures++
    if (this.failures % SETUP_CODE_WARN_EVERY === 0) warnWrongCodes(this.options, this.failures)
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
