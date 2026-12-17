/**
 * Hardening of the SmartShell worker's `process` (features/smartshell.md, "Safety").
 *
 * User code cannot normally reach `process`: the worker runs with code generation from
 * strings disabled, so the usual escape (`db.constructor.constructor("return process")()`)
 * fails. If it ever gets there anyway, it must not be able to signal other processes: the
 * server, the app's main process or the other shell workers (`process.kill(process.ppid)`).
 * The worker never needs to signal anyone; it ends itself with `process.exit`.
 */

const REFUSED = ['kill', '_kill'] as const

export function hardenWorkerProcess(proc: NodeJS.Process = process): void {
  const refuse = (): never => {
    throw new Error('Signalling processes is not allowed in the SmartShell')
  }
  for (const name of REFUSED) {
    if (!(name in proc)) continue
    Object.defineProperty(proc, name, {
      value: refuse,
      writable: false,
      enumerable: false,
      configurable: false
    })
  }
}
