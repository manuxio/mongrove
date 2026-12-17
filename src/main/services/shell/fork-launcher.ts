/**
 * Starts SmartShell workers with `child_process.fork` (server mode and tests).
 *
 * The worker gets a clean environment: none of the server's variables are passed on, in
 * particular not `MONGROVE_SECRET_KEY` (features/smartshell.md, rule 6).
 */
import { fork } from 'node:child_process'
import { parseWorkerMessage, type WorkerChannel, type WorkerLauncher } from './worker-protocol'

export interface ForkLauncherOptions {
  /** The built worker entry (`shell-worker.js`). */
  script: string
  /** Passed to the worker as its first argument. */
  runtimeVersion: string
  /** Node flags (heap limit, permission model). */
  execArgv: string[]
}

/** The minimum environment a Node process needs on the platform; nothing from the parent. */
export function cleanWorkerEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  if (process.platform === 'win32') {
    // Without SystemRoot, Windows cannot load the DNS and crypto providers.
    for (const name of ['SystemRoot', 'SYSTEMROOT', 'windir']) {
      if (source[name]) env[name] = source[name]
    }
  }
  return env
}

export function forkLauncher(options: ForkLauncherOptions): WorkerLauncher {
  return (): WorkerChannel => {
    const child = fork(options.script, [options.runtimeVersion], {
      execArgv: options.execArgv,
      env: cleanWorkerEnv(),
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    })
    let exited = false
    const exitListeners: (() => void)[] = []
    const onExit = (): void => {
      if (exited) return
      exited = true
      for (const listener of exitListeners) listener()
    }
    child.on('exit', onExit)
    child.on('error', onExit)
    return {
      send: (message) => {
        if (!exited && child.connected) child.send(message)
      },
      onMessage: (listener) =>
        child.on('message', (data) => {
          // The worker runs user code: drop anything that is not a well-formed message.
          const message = parseWorkerMessage(data)
          if (message) listener(message)
        }),
      onExit: (listener) => {
        exitListeners.push(listener)
      },
      kill: () => {
        if (!exited) child.kill('SIGKILL')
      }
    }
  }
}
