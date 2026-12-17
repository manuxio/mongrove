/**
 * The mongosh runtime of one SmartShell session (features/smartshell.md). It runs inside the
 * worker process (never in main or in the renderer); tests also run it in-process.
 *
 * It is built from mongosh's own pieces (`ShellInstanceState` + `ShellEvaluator`, the same
 * ones `@mongosh/browser-runtime-core` uses) so that interrupt and the batch size are under
 * our control, and the service provider is wrapped by the read-only guard.
 */
import { EventEmitter } from 'node:events'
import vm from 'node:vm'
import type { MongoClientOptions } from 'mongodb'
import { NodeDriverServiceProvider } from '@mongosh/service-provider-node-driver'
import { ShellInstanceState, type EvaluationListener, type ShellResult } from '@mongosh/shell-api'
import { ShellEvaluator } from '@mongosh/shell-evaluator'
import { ShellApiAutocompleter } from '@mongosh/browser-runtime-core/lib/autocompleter/shell-api-autocompleter.js'
import { toIpc } from '@shared/bson-serialize'
import { formatShellValue } from '@shared/query/shell-format'
import {
  MAX_SHELL_PRINTED_TEXT_PER_RUN,
  MAX_SHELL_PRINTED_VALUES_PER_RUN,
  MAX_SHELL_VALUE_TEXT_LENGTH,
  SHELL_ERROR_CODES,
  type ShellCompletion,
  type ShellError,
  type ShellEvaluateResponse,
  type ShellValue
} from '@shared/types/shell'
import {
  ShellLockedError,
  ShellNewConnectionError,
  guardServiceProvider,
  type GuardState
} from './read-only-guard'
import { applyAuthCallbacks } from '../connections/auth-callbacks'
import type { WorkerInit } from './worker-protocol'
import { fieldCompletions, fieldContext, fieldPaths, isInternalCompletion } from './completion'

const FIELD_SAMPLE_SIZE = 50
const FIELD_SAMPLE_TIME_MS = 2000
const FIELD_CACHE_MS = 60_000

/** MongoDB's MaxTimeMSExpired. */
const MAX_TIME_EXPIRED = 50

const CURSOR_TYPES = new Set([
  'Cursor',
  'AggregationCursor',
  'RunCommandCursor',
  'ChangeStreamCursor'
])

interface CursorPrintable {
  documents: unknown[]
  cursorHasMore: boolean
}

function isCursorPrintable(value: unknown): value is CursorPrintable {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as CursorPrintable).documents) &&
    typeof (value as CursorPrintable).cursorHasMore === 'boolean'
  )
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    return formatShellValue(value, 2)
  } catch {
    return String(value)
  }
}

function ejsonOf(value: unknown): ShellValue['ejson'] {
  if (typeof value === 'function' || typeof value === 'symbol') return null
  try {
    return toIpc(value === undefined ? null : value)
  } catch {
    return null
  }
}

/** Turns one mongosh result into what the renderer shows. */
export function toShellValue(type: string | null, printable: unknown): ShellValue {
  let value = printable
  let hasMore: boolean | undefined
  if ((type !== null && CURSOR_TYPES.has(type)) || isCursorPrintable(printable)) {
    if (isCursorPrintable(printable)) {
      value = printable.documents
      hasMore = printable.cursorHasMore
    }
  }
  let text = textOf(value)
  const truncated = text.length > MAX_SHELL_VALUE_TEXT_LENGTH
  if (truncated) text = text.slice(0, MAX_SHELL_VALUE_TEXT_LENGTH)
  const result: ShellValue = { type, ejson: truncated ? null : ejsonOf(value), text, truncated }
  if (hasMore !== undefined) result.hasMore = hasMore
  return result
}

interface ErrorLike {
  name?: unknown
  message?: unknown
  code?: unknown
}

/** Thrown by `print` once a run has printed more than the output limits allow. */
export class ShellOutputLimitError extends Error {
  override readonly name = 'ShellOutputLimitError'

  constructor() {
    super('The code printed too much output for one run')
  }
}

export function toShellError(error: unknown, guard: GuardState): ShellError {
  const e = (typeof error === 'object' && error !== null ? error : {}) as ErrorLike
  const name = typeof e.name === 'string' ? e.name : 'Error'
  const message = typeof e.message === 'string' ? e.message : String(error)
  const result: ShellError = { name, message }
  if (typeof e.code === 'number' || typeof e.code === 'string') result.code = e.code
  if (error instanceof ShellLockedError || name === 'ShellLockedError') {
    result.mongroveCode = SHELL_ERROR_CODES.locked
  } else if (error instanceof ShellNewConnectionError || name === 'ShellNewConnectionError') {
    result.mongroveCode = SHELL_ERROR_CODES.notAllowed
  } else if (error instanceof ShellOutputLimitError || name === 'ShellOutputLimitError') {
    result.mongroveCode = SHELL_ERROR_CODES.outputLimit
  } else if (name === 'MongoshInterruptedError') {
    result.mongroveCode = SHELL_ERROR_CODES.interrupted
  } else if (e.code === MAX_TIME_EXPIRED && guard.readOnly && guard.timeLimitMs > 0) {
    result.mongroveCode = SHELL_ERROR_CODES.timeLimit
  }
  return result
}

export type PrintSink = (values: ShellValue[]) => void

/** Output printed so far by the current run. */
interface PrintBudget {
  values: number
  text: number
}

let hostRuntimeSupportInstalled = false

/**
 * Installs the async rewriter's runtime support, which `ShellEvaluator` would otherwise
 * install with `eval` on the first run. The worker runs with code generation from strings
 * disabled (features/smartshell.md, "Safety"), so that `eval` would throw; `node:vm` is not
 * affected by the switch. The support code goes into this realm (once per process, as
 * mongosh does) and into the session's context.
 */
function installRuntimeSupport(evaluator: ShellEvaluator, context: vm.Context): void {
  const internals = evaluator as unknown as {
    asyncWriter: { runtimeSupportCode(): string }
    hasAppliedAsyncWriterRuntimeSupport: boolean
  }
  const support = internals.asyncWriter.runtimeSupportCode()
  if (!hostRuntimeSupportInstalled) {
    // In a function, like mongosh's own `eval`: its declarations stay out of the globals.
    vm.runInThisContext(`(function () {\n${support}\n})()`)
    hostRuntimeSupportInstalled = true
  }
  vm.runInContext(support, context)
  internals.hasAppliedAsyncWriterRuntimeSupport = true
}

class InterruptedError extends Error {
  override readonly name = 'MongoshInterruptedError'

  constructor() {
    super('execution was interrupted')
  }
}

export class ShellRuntime {
  private print: PrintSink = () => undefined
  private budget: PrintBudget = { values: 0, text: 0 }
  private autocompleter: ShellApiAutocompleter | null = null
  private running = false
  private interrupted = false
  private rejectRun: ((error: Error) => void) | null = null

  private constructor(
    private readonly provider: NodeDriverServiceProvider,
    private readonly state: ShellInstanceState,
    private readonly evaluator: ShellEvaluator,
    private readonly context: vm.Context,
    private readonly holder: { guard: GuardState }
  ) {}

  static async create(init: WorkerInit): Promise<ShellRuntime> {
    const bus = new EventEmitter()
    const options = {
      ...init.options,
      productName: 'Mongrove',
      productDocsLink: 'https://github.com/manuxio/mongrove'
    } as MongoClientOptions & { productName: string; productDocsLink: string }
    applyAuthCallbacks(options, init.auth)
    const provider = await NodeDriverServiceProvider.connect(init.uri, options, {}, bus)
    const holder = { guard: init.guard }
    const state = new ShellInstanceState(
      guardServiceProvider(provider, () => holder.guard),
      bus
    )
    state.isInteractive = true
    const context = vm.createContext({})
    state.setCtx(context)
    const evaluator = new ShellEvaluator(state)
    installRuntimeSupport(evaluator, context)
    const runtime = new ShellRuntime(provider, state, evaluator, context, holder)
    runtime.installListener(init.batchSize)
    if (init.database) await runtime.evaluateRaw(`use(${JSON.stringify(init.database)})`)
    return runtime
  }

  setGuard(guard: GuardState): void {
    this.holder.guard = guard
  }

  get database(): string {
    try {
      return this.state.currentDb.getName()
    } catch {
      return ''
    }
  }

  private installListener(batchSize: number): void {
    const config = new Map<string, unknown>([['displayBatchSize', batchSize]])
    const listener: EvaluationListener = {
      onPrint: (values: ShellResult[]) => {
        const budget = this.budget
        if (
          budget.values >= MAX_SHELL_PRINTED_VALUES_PER_RUN ||
          budget.text >= MAX_SHELL_PRINTED_TEXT_PER_RUN
        ) {
          throw new ShellOutputLimitError()
        }
        const printed = values.map((value) => toShellValue(value.type, value.printable))
        budget.values += printed.length
        for (const value of printed) budget.text += value.text.length
        this.print(printed)
      },
      // No prompts, no exit, no files: the shell runs inside Mongrove.
      onPrompt: () => {
        throw new Error('Prompts are not supported in the SmartShell')
      },
      onExit: () => Promise.reject(new Error('exit() is not supported in the SmartShell')),
      onLoad: () => {
        throw new Error('load() is not supported in the SmartShell')
      },
      getConfig: (key) => Promise.resolve(config.get(key) as never),
      setConfig: (key, value) => {
        config.set(key, value)
        return Promise.resolve('success' as const)
      },
      resetConfig: (key) => {
        if (key === 'displayBatchSize') config.set(key, batchSize)
        else config.delete(key)
        return Promise.resolve('success' as const)
      },
      validateConfig: () => Promise.resolve(null),
      listConfigOptions: () => Promise.resolve([...config.keys()])
    }
    this.state.setEvaluationListener(listener)
  }

  private evaluateRaw(code: string): Promise<ShellResult> {
    // The rewritten code returns a promise or a value; the evaluator awaits either.
    const evalFn = (source: string): Promise<unknown> =>
      vm.runInContext(source, this.context) as Promise<unknown>
    return this.evaluator.customEval(evalFn, code, this.context, '')
  }

  async evaluate(code: string, print: PrintSink): Promise<ShellEvaluateResponse> {
    const started = performance.now()
    this.print = print
    this.budget = { values: 0, text: 0 }
    this.running = true
    this.interrupted = false
    const stopped = new Promise<never>((_, reject) => {
      this.rejectRun = reject
    })
    try {
      const result = await Promise.race([this.evaluateRaw(code), stopped])
      const value =
        result.printable === undefined && result.type === null
          ? null
          : toShellValue(result.type, result.printable)
      return {
        ok: true,
        value,
        database: this.database,
        durationMs: Math.round(performance.now() - started)
      }
    } catch (error) {
      return {
        ok: false,
        error: toShellError(error, this.holder.guard),
        database: this.database,
        durationMs: Math.round(performance.now() - started)
      }
    } finally {
      this.running = false
      this.rejectRun = null
      this.print = () => undefined
      if (this.interrupted) await this.state.onResumeExecution().catch(() => false)
    }
  }

  async complete(code: string): Promise<ShellCompletion[]> {
    if (!this.autocompleter) {
      this.autocompleter = new ShellApiAutocompleter(this.state)
      await this.state.fetchConnectionInfo().catch(() => undefined)
    }
    const context = fieldContext(code)
    if (context) {
      const fields = await this.sampleFields(context.collection)
      return fieldCompletions(code, context, fields).map((completion) => ({ completion }))
    }
    const items = await this.autocompleter.getCompletions(code)
    return items
      .filter((item) => !isInternalCompletion(item.completion, code))
      .map((item) => ({ completion: item.completion }))
  }

  private readonly fieldCache = new Map<string, { at: number; fields: string[] }>()

  /** Field paths of a sample of the collection, cached for a minute; [] on any error. */
  private async sampleFields(collection: string): Promise<string[]> {
    const database = this.database
    const key = `${database}\u0000${collection}`
    const cached = this.fieldCache.get(key)
    if (cached && Date.now() - cached.at < FIELD_CACHE_MS) return cached.fields
    let fields: string[] = []
    try {
      const documents = await this.provider
        .aggregate(database, collection, [{ $sample: { size: FIELD_SAMPLE_SIZE } }], {
          maxTimeMS: FIELD_SAMPLE_TIME_MS
        })
        .toArray()
      fields = fieldPaths(documents)
    } catch {
      // Views without $sample support, missing privileges…: no field names.
    }
    this.fieldCache.set(key, { at: Date.now(), fields })
    return fields
  }

  /**
   * Stops the running evaluation: sets mongosh's interrupt flag (shell calls then throw),
   * suspends the connections (running operations fail) and ends the run at once. The
   * connections are resumed when the run has ended.
   */
  async interrupt(): Promise<void> {
    if (!this.running || this.interrupted) return
    this.interrupted = true
    await this.state.onInterruptExecution().catch(() => false)
    this.rejectRun?.(new InterruptedError())
  }

  async close(): Promise<void> {
    await this.provider.close().catch(() => undefined)
  }
}
