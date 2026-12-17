/**
 * Messages between main (ShellService) and a SmartShell worker process. Values are plain
 * structured-clone data; BSON results are already canonical EJSON (`ShellValue`).
 */
import type { MongoClientOptions } from 'mongodb'
import type { ShellCompletion, ShellEvaluateResponse, ShellValue } from '@shared/types/shell'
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
