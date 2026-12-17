/**
 * Messages between main (ShellService) and a SmartShell worker process. Values are plain
 * structured-clone data; BSON results are already canonical EJSON (`ShellValue`).
 */
import type { MongoClientOptions } from 'mongodb'
import {
  MAX_SHELL_VALUE_TEXT_LENGTH,
  SHELL_ERROR_CODES,
  type ShellCompletion,
  type ShellError,
  type ShellEvaluateResponse,
  type ShellValue
} from '@shared/types/shell'
import type { AuthCallbackData } from '../connections/auth-callbacks'
import type { GuardState } from './read-only-guard'

export interface WorkerInit {
  uri: string
  /** Driver options with credentials and TLS material in memory (never file paths). */
  options: MongoClientOptions
  /** Credentials the driver takes as callbacks (features/auth-mechanisms.md). */
  auth?: AuthCallbackData
  database: string
  guard: GuardState
  /** Documents shown per cursor batch (`it`). */
  batchSize: number
}

export type MainToWorker =
  | { t: 'init'; init: WorkerInit }
  | { t: 'eval'; id: number; code: string }
  | { t: 'complete'; id: number; code: string }
  | { t: 'guard'; guard: GuardState }
  | { t: 'interrupt' }
  | { t: 'close' }

export type WorkerToMain =
  | { t: 'ready'; runtimeVersion: string }
  | { t: 'initError'; message: string }
  | { t: 'print'; id: number; values: ShellValue[] }
  | { t: 'result'; id: number; response: ShellEvaluateResponse }
  | { t: 'completions'; id: number; items: ShellCompletion[] }
  | { t: 'interrupted' }
  | { t: 'closed' }

/** The transport of one worker: a utilityProcess, a forked child or an in-process fake. */
export interface WorkerChannel {
  send(message: MainToWorker): void
  onMessage(listener: (message: WorkerToMain) => void): void
  /** Called once when the process exits (or the fake is closed), for any reason. */
  onExit(listener: () => void): void
  /** Kills the process at once. */
  kill(): void
}

/** Starts a worker process. Desktop: Electron utilityProcess; server: child_process.fork. */
export type WorkerLauncher = () => WorkerChannel

// ---------------------------------------------------------------------------------------
// Validation of the worker's messages. The worker runs user code, so main never trusts the
// shape of what it sends: anything unexpected is dropped.

type Unknown = Record<string, unknown>

const MAX_VALUES_PER_MESSAGE = 1000
const MAX_COMPLETIONS = 5000
const MAX_EJSON_DEPTH = 200
const MAX_NAME_LENGTH = 1000
const MAX_MESSAGE_LENGTH = 100_000
const KNOWN_ERROR_CODES = new Set<string>(Object.values(SHELL_ERROR_CODES))

function isRecord(value: unknown): value is Unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isShortString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}

/** A JSON value (canonical EJSON is plain JSON), not nested deeper than the limit. */
function isJsonValue(value: unknown, depth = 0): boolean {
  if (depth > MAX_EJSON_DEPTH) return false
  if (value === null) return true
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return true
    case 'number':
      return Number.isFinite(value)
    case 'object':
      if (Array.isArray(value)) return value.every((item) => isJsonValue(item, depth + 1))
      if (Object.getPrototypeOf(value) !== Object.prototype) return false
      return Object.values(value).every((item) => isJsonValue(item, depth + 1))
    default:
      return false
  }
}

function isShellValue(value: unknown): value is ShellValue {
  if (!isRecord(value)) return false
  const { type, ejson, text, truncated, hasMore } = value
  return (
    (type === null || isShortString(type, MAX_NAME_LENGTH)) &&
    isShortString(text, MAX_SHELL_VALUE_TEXT_LENGTH) &&
    typeof truncated === 'boolean' &&
    (hasMore === undefined || typeof hasMore === 'boolean') &&
    (ejson === null || isJsonValue(ejson))
  )
}

function isShellError(value: unknown): value is ShellError {
  if (!isRecord(value)) return false
  const { name, message, code, mongroveCode } = value
  return (
    isShortString(name, MAX_NAME_LENGTH) &&
    isShortString(message, MAX_MESSAGE_LENGTH) &&
    (code === undefined ||
      (typeof code === 'number' && Number.isFinite(code)) ||
      isShortString(code, MAX_NAME_LENGTH)) &&
    (mongroveCode === undefined ||
      (typeof mongroveCode === 'string' && KNOWN_ERROR_CODES.has(mongroveCode)))
  )
}

function isEvaluateResponse(value: unknown): value is ShellEvaluateResponse {
  if (!isRecord(value)) return false
  const { ok, database, durationMs } = value
  if (!isShortString(database, MAX_NAME_LENGTH)) return false
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return false
  }
  if (ok === true) return value['value'] === null || isShellValue(value['value'])
  if (ok === false) return isShellError(value['error'])
  return false
}

function isCompletion(value: unknown): value is ShellCompletion {
  return isRecord(value) && isShortString(value['completion'], MAX_MESSAGE_LENGTH)
}

/** The worker's message when it has the expected shape, otherwise null. */
export function parseWorkerMessage(data: unknown): WorkerToMain | null {
  if (!isRecord(data)) return null
  switch (data['t']) {
    case 'ready':
      return isShortString(data['runtimeVersion'], MAX_NAME_LENGTH)
        ? { t: 'ready', runtimeVersion: data['runtimeVersion'] }
        : null
    case 'initError':
      return isShortString(data['message'], MAX_MESSAGE_LENGTH)
        ? { t: 'initError', message: data['message'] }
        : null
    case 'print': {
      const { id, values } = data
      if (!isId(id) || !Array.isArray(values) || values.length > MAX_VALUES_PER_MESSAGE) {
        return null
      }
      return values.every(isShellValue) ? { t: 'print', id, values } : null
    }
    case 'result': {
      const { id, response } = data
      return isId(id) && isEvaluateResponse(response) ? { t: 'result', id, response } : null
    }
    case 'completions': {
      const { id, items } = data
      if (!isId(id) || !Array.isArray(items) || items.length > MAX_COMPLETIONS) return null
      return items.every(isCompletion) ? { t: 'completions', id, items } : null
    }
    case 'interrupted':
      return { t: 'interrupted' }
    case 'closed':
      return { t: 'closed' }
    default:
      return null
  }
}
