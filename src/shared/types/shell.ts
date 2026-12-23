/**
 * SmartShell (features/smartshell.md): types shared by main, preload and renderer.
 *
 * Results cross IPC as canonical EJSON (`EjsonPayload`) for the Tree/Table views, plus a
 * ready-made text in mongosh's format for the console.
 */
import type { EjsonPayload } from '../bson-serialize'

/** Time limit choices for read-only-locked shells, in milliseconds; 0 = no limit. */
export const SHELL_LOCKED_TIME_LIMITS_MS = [30000, 60000, 120000, 300000, 600000, 0] as const
export const DEFAULT_SHELL_LOCKED_TIME_LIMIT_MS = 120000

/** Longest script accepted by `shell:evaluate` (characters). */
export const MAX_SHELL_CODE_LENGTH = 1_000_000
/** Longest text of one printed value; longer texts are cut (features/smartshell.md). */
export const MAX_SHELL_VALUE_TEXT_LENGTH = 1_000_000
/**
 * Output of one run (features/smartshell.md, "Output limits"): values printed, and characters
 * of their text. Past either limit the worker makes `print` throw `errors:shell.outputLimit`
 * and main stops forwarding the run's output (`shell:notice.outputLimit`).
 */
export const MAX_SHELL_PRINTED_VALUES_PER_RUN = 10_000
export const MAX_SHELL_PRINTED_TEXT_PER_RUN = 16_000_000
/** Seconds Stop waits for the runtime before the worker process is killed. */
export const SHELL_INTERRUPT_GRACE_MS = 5000

export interface ShellStartRequest {
  connectionId: string
  /** The database `db` points to at start. */
  database: string
  /** True while the tab is read-only-locked (rule 4 of the spec). */
  locked: boolean
}

export interface ShellStartResponse {
  sessionId: string
  /** The version of the bundled mongosh runtime. */
  runtimeVersion: string
  /** True when writes are refused (locked tab or read-only user). */
  readOnly: boolean
  /** The time limit applied while read-only, in ms; 0 = none. */
  timeLimitMs: number
}

export interface ShellSessionRequest {
  sessionId: string
}

export interface ShellEvaluateRequest {
  sessionId: string
  /** Chosen by the renderer; tags the `shell:output` events of this run. */
  runId: string
  code: string
}

/** One value printed or returned by the shell. */
export interface ShellValue {
  /** mongosh's result type (`Cursor`, `InsertOneResult`, `Document`…); null for plain values. */
  type: string | null
  /** The value as canonical EJSON; null when it cannot be represented (functions…). */
  ejson: EjsonPayload | null
  /** The value in mongosh's console format, cut at MAX_SHELL_VALUE_TEXT_LENGTH. */
  text: string
  /** True when `text` was cut. */
  truncated: boolean
  /** For cursor results: whether `it` would show more documents. */
  hasMore?: boolean
}

export interface ShellError {
  /** The error name (`MongoServerError`, `SyntaxError`…), untranslated. */
  name: string
  /** mongosh's or the server's message, untranslated. */
  message: string
  /** MongoDB error code or mongosh code, when there is one. */
  code?: number | string
  /** Mongrove's own i18n code (locked connection, time limit, interrupted, restarted…). */
  mongroveCode?: string
}

export type ShellEvaluateResponse =
  | {
      ok: true
      /** The value of the last expression; null when there is nothing to show. */
      value: ShellValue | null
      /** The database `db` points to after the run (`use` may change it). */
      database: string
      durationMs: number
    }
  | { ok: false; error: ShellError; database: string; durationMs: number }

export interface ShellSetLockedRequest {
  sessionId: string
  locked: boolean
}

export interface ShellSetLockedResponse {
  readOnly: boolean
  timeLimitMs: number
}

export interface ShellCompleteRequest {
  sessionId: string
  /** The code up to the cursor. */
  code: string
}

export interface ShellCompletion {
  completion: string
}

/** Pushed to the window (or browser tab) that owns the session while code runs. */
export type ShellOutputEvent =
  | { sessionId: string; runId: string; kind: 'print'; values: ShellValue[] }
  | {
      sessionId: string
      /** Empty when the notice is not tied to a run (the worker exited while idle). */
      runId: string
      kind: 'notice'
      /** i18n code in the `shell` namespace, e.g. `shell:notice.restarted`. */
      code: string
    }

/** i18n codes of Mongrove's own shell errors and notices. */
export const SHELL_ERROR_CODES = {
  notFound: 'errors:shell.sessionNotFound',
  busy: 'errors:shell.busy',
  notAllowed: 'errors:shell.notAllowed',
  /** The worker could not connect or start (the driver's own message is kept). */
  startFailed: 'errors:shell.startFailed',
  /** The worker process ended before the shell was ready, or is not running. */
  processExited: 'errors:shell.processExited',
  /** The worker was not ready in time. */
  startTimeout: 'errors:shell.startTimeout',
  locked: 'errors:shell.locked',
  interrupted: 'errors:shell.interrupted',
  restarted: 'errors:shell.restarted',
  timeLimit: 'errors:shell.timeLimit',
  /** The run printed more than the output limits allow. */
  outputLimit: 'errors:shell.outputLimit',
  /** The code threw (history entries; the runtime's message follows). */
  runFailed: 'errors:shell.runFailed'
} as const

/** Codes that mean the shell has no running process. */
export const SHELL_START_ERROR_CODES: readonly string[] = [
  SHELL_ERROR_CODES.startFailed,
  SHELL_ERROR_CODES.processExited,
  SHELL_ERROR_CODES.startTimeout
]

export const SHELL_NOTICES = {
  /** The worker was killed (Stop did not end the run in time, or it crashed). */
  restarted: 'shell:notice.restarted',
  /** The run's output went past the limits: the rest is not shown. */
  outputLimit: 'shell:notice.outputLimit'
} as const
