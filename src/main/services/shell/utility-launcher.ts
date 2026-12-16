/**
 * Starts SmartShell workers as Electron utility processes (desktop app). The worker gets a
 * clean environment and a heap limit (features/smartshell.md, "Safety").
 */
import { utilityProcess } from 'electron'
import { cleanWorkerEnv } from './fork-launcher'
import type { WorkerChannel, WorkerLauncher, WorkerToMain } from './worker-protocol'

export const SHELL_WORKER_HEAP_MB = 512

export function utilityLauncher(script: string, runtimeVersion: string): WorkerLauncher {
  return (): WorkerChannel => {
    const child = utilityProcess.fork(script, [runtimeVersion], {
      serviceName: 'Mongrove SmartShell',
      execArgv: [`--max-old-space-size=${SHELL_WORKER_HEAP_MB}`],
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
      onMessage: (listener) => child.on('message', (data) => listener(data as WorkerToMain)),
      onExit: (listener) => {
        exitListeners.push(listener)
      },
      kill: () => {
        if (!exited) child.kill()
      }
    }
  }
}
