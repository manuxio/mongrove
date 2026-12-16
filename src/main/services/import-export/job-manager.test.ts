import { describe, expect, it, vi } from 'vitest'
import {
  IMPORT_EXPORT_ERROR_CODES,
  MAX_FINISHED_JOBS,
  MAX_RUNNING_JOBS,
  type JobInfo
} from '@shared/types/import-export'
import { IpcRequestError } from '../../ipc/errors'
import { JobFailure, JobManager, type JobContext, type JobDescription } from './job-manager'

const DESCRIPTION: JobDescription = {
  kind: 'export',
  format: 'json',
  connectionId: 'c',
  namespaces: ['db.c'],
  namespaceCount: 1,
  sourceKind: 'namespaces',
  target: 'c.json'
}

function manager(options: { throttleMs?: number; now?: () => number } = {}): {
  jobs: JobManager
  changed: JobInfo[]
  removed: string[]
} {
  const changed: JobInfo[] = []
  const removed: string[] = []
  const jobs = new JobManager({
    ...options,
    events: {
      changed: (_owner, job) => changed.push(job),
      removed: (_owner, jobId) => removed.push(jobId)
    }
  })
  return { jobs, changed, removed }
}

/** A job that waits until released, then returns. */
function controllable(): {
  run: (
    context: JobContext
  ) => Promise<{ documents: number; errors: []; errorsTruncated: false; files: [] }>
  context: () => JobContext
  release: () => void
} {
  let release = (): void => undefined
  let captured: JobContext | undefined
  return {
    run: async (context) => {
      captured = context
      await new Promise<void>((resolve, reject) => {
        release = resolve
        context.signal.addEventListener('abort', () => reject(new Error('aborted')))
      })
      return { documents: 1, errors: [], errorsTruncated: false, files: [] }
    },
    context: () => {
      if (!captured) throw new Error('not started')
      return captured
    },
    release: () => release()
  }
}

describe('JobManager', () => {
  it('runs a job, reports start and end, keeps it per owner until dismissed', async () => {
    const { jobs, changed, removed } = manager()
    const cleanup = vi.fn(() => Promise.resolve())
    const job = jobs.start('alice', DESCRIPTION, {
      run: () =>
        Promise.resolve({ documents: 3, errors: [], errorsTruncated: false, files: ['c.json'] }),
      cleanup
    })
    expect(job.state).toBe('running')
    await jobs.idle()
    expect(changed.map((c) => c.state)).toEqual(['running', 'done'])
    expect(jobs.list('alice')).toHaveLength(1)
    expect(jobs.list('bob')).toEqual([])
    expect(jobs.get('bob', job.id)).toBeUndefined()
    await jobs.dismiss('bob', job.id)
    expect(jobs.list('alice')).toHaveLength(1)
    await jobs.dismiss('alice', job.id)
    expect(removed).toEqual([job.id])
    expect(cleanup).toHaveBeenCalledOnce()
  })

  it('throttles progress events and computes rate and ETA', async () => {
    let now = 0
    const { jobs, changed } = manager({ throttleMs: 250, now: () => now })
    const job = controllable()
    const info = jobs.start('o', DESCRIPTION, { run: job.run })
    await Promise.resolve()
    await Promise.resolve()
    const context = job.context()
    now = 1000
    context.progress({ documents: 100, bytes: 1000, totalDocuments: 400 })
    now = 1100
    context.progress({ documents: 200, bytes: 2000 })
    const running = changed.filter((c) => c.state === 'running')
    expect(running).toHaveLength(2)
    expect(running[1]?.progress).toMatchObject({
      documents: 100,
      docsPerSecond: 100,
      etaSeconds: 3
    })
    expect(jobs.get('o', info.id)?.progress.documents).toBe(200)
    job.release()
    await jobs.idle()
    expect(changed.at(-1)?.state).toBe('done')
  })

  it('cancels a running job; failures keep their code and partial result', async () => {
    const { jobs } = manager()
    const job = controllable()
    const info = jobs.start('o', DESCRIPTION, { run: job.run })
    await Promise.resolve()
    await jobs.cancel('o', info.id)
    expect(jobs.get('o', info.id)?.state).toBe('cancelled')
    await expect(jobs.dismiss('o', 'unknown')).resolves.toBeUndefined()

    const failing = jobs.start('o', DESCRIPTION, {
      run: () =>
        Promise.reject(
          new JobFailure(IMPORT_EXPORT_ERROR_CODES.invalidJson, 'bad', {
            documents: 2,
            errors: [],
            errorsTruncated: false,
            files: []
          })
        )
    })
    const ipc = jobs.start('o', DESCRIPTION, {
      run: () => Promise.reject(new IpcRequestError('errors:query.server', 'server said no'))
    })
    const unexpected = jobs.start('o', DESCRIPTION, {
      run: () => Promise.reject(new Error('secret details'))
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await jobs.idle()
    log.mockRestore()
    expect(jobs.get('o', failing.id)).toMatchObject({
      state: 'failed',
      error: { code: IMPORT_EXPORT_ERROR_CODES.invalidJson },
      result: { documents: 2 }
    })
    expect(jobs.get('o', ipc.id)?.error).toEqual({
      code: 'errors:query.server',
      message: 'server said no'
    })
    expect(jobs.get('o', unexpected.id)?.error).toEqual({
      code: 'errors:ipc.internal',
      message: 'Internal error'
    })
  })

  it('limits running jobs per owner and finished jobs kept', async () => {
    const { jobs, removed } = manager()
    const running = Array.from({ length: MAX_RUNNING_JOBS }, () => controllable())
    running.forEach((job) => jobs.start('o', DESCRIPTION, { run: job.run }))
    expect(() => jobs.start('o', DESCRIPTION, { run: controllable().run })).toThrow(
      expect.objectContaining({ code: IMPORT_EXPORT_ERROR_CODES.tooManyJobs })
    )
    // Another owner is not limited by these.
    expect(() =>
      jobs.start('other', DESCRIPTION, {
        run: () => Promise.resolve({ documents: 0, errors: [], errorsTruncated: false, files: [] })
      })
    ).not.toThrow()
    await jobs.cancelWhere((owner) => owner === 'o')
    for (let i = 0; i < MAX_FINISHED_JOBS; i++) {
      jobs.start('o', DESCRIPTION, {
        run: () => Promise.resolve({ documents: 0, errors: [], errorsTruncated: false, files: [] })
      })
      await jobs.idle()
    }
    expect(jobs.list('o')).toHaveLength(MAX_FINISHED_JOBS)
    expect(removed.length).toBe(MAX_RUNNING_JOBS)
    await expect(
      jobs.dismiss('o', jobs.start('o', DESCRIPTION, { run: controllable().run }).id)
    ).rejects.toThrow('still running')
    await jobs.closeAll()
    expect(jobs.list('o')).toEqual([])
  })
})
