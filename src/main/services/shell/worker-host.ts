/**
 * The message loop of a SmartShell worker, independent of the transport: the worker entry
 * wires it to the process, tests wire it to an in-process channel.
 */
import { ShellRuntime } from './shell-runtime'
import type { MainToWorker, WorkerToMain } from './worker-protocol'

export interface WorkerPort {
  post(message: WorkerToMain): void
  onMessage(listener: (message: MainToWorker) => void): void
  /** Ends the process (or the fake). */
  exit(): void
}

export function runWorker(port: WorkerPort, runtimeVersion: string): void {
  let runtime: ShellRuntime | null = null
  // Evaluations and completions run one at a time, in order.
  let queue: Promise<void> = Promise.resolve()
  const enqueue = (task: () => Promise<void>): void => {
    queue = queue.then(task, task)
  }

  port.onMessage((message) => {
    switch (message.t) {
      case 'init':
        enqueue(async () => {
          try {
            runtime = await ShellRuntime.create(message.init)
            port.post({ t: 'ready', runtimeVersion })
          } catch (error) {
            port.post({ t: 'initError', message: (error as Error)?.message ?? String(error) })
          }
        })
        return
      case 'eval':
        enqueue(async () => {
          if (!runtime) return
          const response = await runtime.evaluate(message.code, (values) =>
            port.post({ t: 'print', id: message.id, values })
          )
          port.post({ t: 'result', id: message.id, response })
        })
        return
      case 'complete':
        enqueue(async () => {
          const items = runtime ? await runtime.complete(message.code).catch(() => []) : []
          port.post({ t: 'completions', id: message.id, items })
        })
        return
      case 'guard':
        // Applies at once, also to a running evaluation.
        runtime?.setGuard(message.guard)
        return
      case 'interrupt':
        // Not queued: it must reach the running evaluation.
        void (runtime?.interrupt() ?? Promise.resolve()).then(() =>
          port.post({ t: 'interrupted' })
        )
        return
      case 'close':
        void (runtime?.close() ?? Promise.resolve()).finally(() => {
          port.post({ t: 'closed' })
          port.exit()
        })
        return
    }
  })
}
