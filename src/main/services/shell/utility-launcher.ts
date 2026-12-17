/**
 * Starts SmartShell workers as Electron utility processes (desktop app). The worker gets a
 * clean environment, a heap limit and no code generation from strings
 * (features/smartshell.md, "Safety").
 *
 * A utility process ignores Node's own options in `execArgv` (checked with Electron 45: the
 * flags show up in `process.execArgv` but have no effect), so the heap limit and the code
 * generation switch go through `--js-flags`, which V8 does apply. Node's permission model
 * (`--permission`, used by server mode) cannot be enabled this way at all: see the spec.
 */
import { utilityProcess } from 'electron'
import { cleanWorkerEnv } from './fork-launcher'
import { parseWorkerMessage, type WorkerChannel, type WorkerLauncher } from './worker-protocol'

export const SHELL_WORKER_HEAP_MB = 512

/** The V8 flags of the desktop worker, as one `--js-flags` switch. */
export function utilityWorkerExecArgv(heapMb: number = SHELL_WORKER_HEAP_MB): string[] {
  return [`--js-flags=--max-old-space-size=${heapMb} --disallow-code-generation-from-strings`]
}

export function utilityLauncher(script: string, runtimeVersion: string): WorkerLauncher {
  return (): WorkerChannel => {
    const child = utilityProcess.fork(script, [runtimeVersion], {
      serviceName: 'Mongrove SmartShell',
      execArgv: utilityWorkerExecArgv(),
      env: cleanWorkerEnv(),
      stdio: 'ignore'
    })
    let exited = false
    const exitListeners: (() => void)[] = []
    child.on('exit', () => {
      if (exited) return
      exited = true
      for (const listener of exitListeners) listener()
    })
    return {
      send: (message) => {
        if (!exited) child.postMessage(message)
      },
      onMessage: (listener) =>
        child.on('message', (data: unknown) => {
          // The worker runs user code: drop anything that is not a well-formed message.
          const message = parseWorkerMessage(data)
          if (message) listener(message)
        }),
      onExit: (listener) => {
        exitListeners.push(listener)
      },
      kill: () => {
        if (!exited) child.kill()
      }
    }
  }
}
