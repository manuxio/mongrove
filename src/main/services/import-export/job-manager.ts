/**
 * The jobs registry (features/import-export.md, "Jobs"): long import / export operations
 * run in the background, each with an owner (desktop: the app; server mode: the user),
 * throttled progress events, a moving-average rate, an ETA when a total is known, cancel
 * through an `AbortSignal`, and a bounded list of finished jobs.
 */
import { randomUUID } from 'node:crypto'
import {
  IMPORT_EXPORT_ERROR_CODES,
  MAX_FINISHED_JOBS,
  MAX_RUNNING_JOBS,
  type JobInfo,
  type JobProgress,
  type JobResult
} from '@shared/types/import-export'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'

/** Who sees and controls a job: `local` in the desktop app, the user's `sub` in server mode. */
export type JobOwner = string

export interface JobEvents {
  changed(owner: JobOwner, job: JobInfo): void
  removed(owner: JobOwner, jobId: string): void
}

export interface JobContext {
  readonly signal: AbortSignal
  /** Merges a progress update; events are throttled. */
  progress(update: Partial<JobProgress>): void
  /** Throws when the job was cancelled. */
  throwIfCancelled(): void
}

/** The job's outcome when it stops early (failed, or cancelled with partial counts). */
export class JobFailure extends Error {
  override readonly name = 'JobFailure'

  constructor(
    readonly code: string,
    message: string,
    readonly result?: JobResult
  ) {
    super(message)
  }
}

export type JobDescription = Omit<
  JobInfo,
  'id' | 'state' | 'startedAt' | 'finishedAt' | 'progress' | 'result' | 'error'
> & { progress?: Partial<JobProgress> }

export interface JobRun {
  /** Does the work; returns the result. Throw `JobFailure` to fail with a partial result. */
  run(context: JobContext): Promise<JobResult>
  /** Called when the job leaves the list (dismissed or evicted): delete downloads… */
  cleanup?(): Promise<void>
}

interface Entry {
  owner: JobOwner
  info: JobInfo
  controller: AbortController
  cleanup?: () => Promise<void>
  samples: { at: number; documents: number; bytes: number }[]
  lastEmit: number
  timer: ReturnType<typeof setTimeout> | undefined
  done: Promise<void>
}

export interface JobManagerOptions {
  events: JobEvents
  /** Minimum interval between progress events of one job (default 250 ms). */
  throttleMs?: number
  now?: () => number
  /** Logs unexpected failures (default console.error). */
  log?: (message: string, error: unknown) => void
}

const RATE_WINDOW_MS = 5000

function errorOf(error: unknown): { code: string; message: string } {
  if (error instanceof JobFailure) return { code: error.code, message: error.message }
  if (error instanceof IpcRequestError) return { code: error.code, message: error.message }
  return { code: 'errors:ipc.internal', message: 'Internal error' }
}

export class JobManager {
  private readonly jobs = new Map<string, Entry>()
  private readonly throttleMs: number
  private readonly now: () => number

  constructor(private readonly options: JobManagerOptions) {
    this.throttleMs = options.throttleMs ?? 250
    this.now = options.now ?? Date.now
  }

  /** Starts a job; refuses past `MAX_RUNNING_JOBS` running jobs of the same owner. */
  start(owner: JobOwner, description: JobDescription, job: JobRun): JobInfo {
    const running = [...this.jobs.values()].filter(
      (entry) => entry.owner === owner && entry.info.state === 'running'
    ).length
    if (running >= MAX_RUNNING_JOBS) {
      throw new IpcRequestError(IMPORT_EXPORT_ERROR_CODES.tooManyJobs, 'Too many jobs running')
    }
    const { progress, ...rest } = description
    const info: JobInfo = {
      ...rest,
      id: randomUUID(),
      state: 'running',
      startedAt: new Date(this.now()).toISOString(),
      progress: { documents: 0, bytes: 0, docsPerSecond: 0, ...progress }
    }
    const controller = new AbortController()
    const entry: Entry = {
      owner,
      info,
      controller,
      ...(job.cleanup ? { cleanup: () => job.cleanup?.() ?? Promise.resolve() } : {}),
      samples: [{ at: this.now(), documents: 0, bytes: 0 }],
      lastEmit: 0,
      timer: undefined,
      done: Promise.resolve()
    }
    this.jobs.set(info.id, entry)
    this.emit(entry)
    entry.done = this.execute(entry, job)
    return { ...info }
  }

  /** The owner's jobs, newest first. */
  list(owner: JobOwner): JobInfo[] {
    return [...this.jobs.values()]
      .filter((entry) => entry.owner === owner)
      .map((entry) => this.snapshot(entry))
      .reverse()
  }

  get(owner: JobOwner, jobId: string): JobInfo | undefined {
    const entry = this.jobs.get(jobId)
    return entry && entry.owner === owner ? this.snapshot(entry) : undefined
  }

  /** Cancels a running job of this owner; resolves when it has stopped. */
  async cancel(owner: JobOwner, jobId: string): Promise<void> {
    const entry = this.jobs.get(jobId)
    if (!entry || entry.owner !== owner) return
    if (entry.info.state === 'running') entry.controller.abort(new Error('Job cancelled'))
    await entry.done
  }

  /** Cancels the running jobs that match (access revoked, connection closed…). */
  async cancelWhere(match: (owner: JobOwner, job: JobInfo) => boolean): Promise<void> {
    const stopping = [...this.jobs.values()].filter(
      (entry) => entry.info.state === 'running' && match(entry.owner, entry.info)
    )
    for (const entry of stopping) entry.controller.abort(new Error('Job cancelled'))
    await Promise.all(stopping.map((entry) => entry.done))
  }

  /** Removes a finished job from the list. A running job must be cancelled first. */
  async dismiss(owner: JobOwner, jobId: string): Promise<void> {
    const entry = this.jobs.get(jobId)
    if (!entry || entry.owner !== owner) return
    if (entry.info.state === 'running') throw invalidRequest('The job is still running')
    await this.remove(entry)
  }

  /** Resolves when every job has stopped (tests, shutdown). */
  async idle(): Promise<void> {
    await Promise.all([...this.jobs.values()].map((entry) => entry.done))
  }

  /** Cancels everything and removes every job (shutdown). */
  async closeAll(): Promise<void> {
    await this.cancelWhere(() => true)
    for (const entry of [...this.jobs.values()]) await this.remove(entry)
  }

  private async execute(entry: Entry, job: JobRun): Promise<void> {
    const context: JobContext = {
      signal: entry.controller.signal,
      progress: (update) => this.update(entry, update),
      throwIfCancelled: () => {
        if (entry.controller.signal.aborted) {
          throw new JobFailure(IMPORT_EXPORT_ERROR_CODES.cancelled, 'Job cancelled')
        }
      }
    }
    // Let `start` return (and the renderer get the id) before any work happens.
    await Promise.resolve()
    if (entry.controller.signal.aborted) {
      this.finish(entry, 'cancelled', undefined)
      return
    }
    try {
      const result = await job.run(context)
      this.finish(entry, entry.controller.signal.aborted ? 'cancelled' : 'done', result)
    } catch (error) {
      const result = error instanceof JobFailure ? error.result : undefined
      if (entry.controller.signal.aborted) {
        this.finish(entry, 'cancelled', result)
      } else {
        if (!(error instanceof JobFailure) && !(error instanceof IpcRequestError)) {
          ;(this.options.log ?? ((m, e) => console.error(m, e)))('[jobs] job failed', error)
        }
        this.finish(entry, 'failed', result, errorOf(error))
      }
    }
  }

  private finish(
    entry: Entry,
    state: JobInfo['state'],
    result: JobResult | undefined,
    error?: { code: string; message: string }
  ): void {
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    entry.timer = undefined
    entry.info.state = state
    entry.info.finishedAt = new Date(this.now()).toISOString()
    entry.info.progress.docsPerSecond = 0
    delete entry.info.progress.etaSeconds
    if (result) entry.info.result = result
    if (error) entry.info.error = error
    this.emit(entry)
    void this.evictFinished(entry.owner)
  }

  private async evictFinished(owner: JobOwner): Promise<void> {
    const finished = [...this.jobs.values()].filter(
      (entry) => entry.owner === owner && entry.info.state !== 'running'
    )
    const excess = finished.length - MAX_FINISHED_JOBS
    for (const entry of finished.slice(0, Math.max(0, excess))) await this.remove(entry)
  }

  private async remove(entry: Entry): Promise<void> {
    if (!this.jobs.delete(entry.info.id)) return
    if (entry.timer !== undefined) clearTimeout(entry.timer)
    this.options.events.removed(entry.owner, entry.info.id)
    await entry.cleanup?.().catch(() => undefined)
  }

  private update(entry: Entry, update: Partial<JobProgress>): void {
    if (entry.info.state !== 'running') return
    const progress = { ...entry.info.progress, ...update }
    const now = this.now()
    entry.samples.push({ at: now, documents: progress.documents, bytes: progress.bytes })
    while (entry.samples.length > 2 && now - (entry.samples[1]?.at ?? now) > RATE_WINDOW_MS) {
      entry.samples.shift()
    }
    const first = entry.samples[0]
    const elapsed = first ? (now - first.at) / 1000 : 0
    if (first && elapsed > 0.2) {
      progress.docsPerSecond = Math.max(0, (progress.documents - first.documents) / elapsed)
      const bytesPerSecond = Math.max(0, (progress.bytes - first.bytes) / elapsed)
      if (progress.totalDocuments !== undefined && progress.docsPerSecond > 0) {
        progress.etaSeconds = Math.max(
          0,
          (progress.totalDocuments - progress.documents) / progress.docsPerSecond
        )
      } else if (progress.totalBytes !== undefined && bytesPerSecond > 0) {
        progress.etaSeconds = Math.max(0, (progress.totalBytes - progress.bytes) / bytesPerSecond)
      } else {
        delete progress.etaSeconds
      }
    }
    entry.info.progress = progress
    const wait = this.throttleMs - (now - entry.lastEmit)
    if (wait <= 0) {
      this.emit(entry)
    } else if (entry.timer === undefined) {
      entry.timer = setTimeout(() => {
        entry.timer = undefined
        if (entry.info.state === 'running') this.emit(entry)
      }, wait)
      entry.timer.unref?.()
    }
  }

  private emit(entry: Entry): void {
    entry.lastEmit = this.now()
    this.options.events.changed(entry.owner, this.snapshot(entry))
  }

  private snapshot(entry: Entry): JobInfo {
    return structuredClone(entry.info)
  }
}
