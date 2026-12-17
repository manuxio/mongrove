/**
 * Entry point of the SmartShell worker process (features/smartshell.md, "Safety"). Built as
 * its own file: `out/main/shell-worker.js` (desktop, Electron utilityProcess) and
 * `out/server/shell-worker.js` (server mode, child_process.fork).
 *
 * Nothing here imports Electron. The runtime version comes from main as the first argument.
 */
import { hardenWorkerProcess } from './harden-process'
import { runWorker, type WorkerPort } from './worker-host'
import type { MainToWorker, WorkerToMain } from './worker-protocol'

interface ParentPort {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(message: unknown): void
}

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort

function makePort(): WorkerPort {
  if (parentPort) {
    // Electron utilityProcess.
    return {
      post: (message: WorkerToMain) => parentPort.postMessage(message),
      onMessage: (listener) =>
        parentPort.on('message', (event) => listener(event.data as MainToWorker)),
      exit: () => process.exit(0)
    }
  }
  // child_process.fork (server mode and tests): advanced serialization keeps Buffers.
  return {
    post: (message: WorkerToMain) => process.send?.(message),
    onMessage: (listener) => process.on('message', (data) => listener(data as MainToWorker)),
    exit: () => process.exit(0)
  }
}

// A disconnected parent means main is gone: never outlive it.
process.on('disconnect', () => process.exit(0))

// The worker never signals other processes (the server, the app, other workers).
hardenWorkerProcess()

runWorker(makePort(), process.argv[2] ?? '')
