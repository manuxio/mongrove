/**
 * The SmartShell worker as a real child process (features/smartshell.md, "Safety"): the
 * worker entry is built once with Vite, then started with `child_process.fork` exactly as
 * server mode does. Covers Stop on a synchronous endless loop (kill and restart), the clean
 * environment and Node's permission model.
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { SHELL_ERROR_CODES, SHELL_NOTICES, type ShellOutputEvent } from '@shared/types/shell'
import { shellWorkerExecArgv } from '../../../server/shell/worker-flags'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { forkLauncher } from './fork-launcher'
import { ShellService, type ShellOwner } from './shell-service'

const REPO = resolve(import.meta.dirname, '..', '..', '..', '..')
// Inside node_modules so the built worker resolves its (external) dependencies from there,
// and so that the permission model (which allows node_modules) lets it load itself.
const BUILD_DIR = join(REPO, 'node_modules', '.cache', `mongrove-shell-worker-${randomUUID()}`)
const SCRIPT = join(BUILD_DIR, 'shell-worker.mjs')
const OUTSIDE_DIR = join(tmpdir(), `mongrove-shell-outside-${randomUUID()}`)
const OUTSIDE_FILE = join(OUTSIDE_DIR, 'secret.txt')
const SECRET_VAR = 'MONGROVE_SECRET_KEY'
/** `process` as user code can reach it when code generation from strings is allowed. */
const PROCESS = 'db.constructor.constructor("return process")()'
const NO_CODEGEN = '--disallow-code-generation-from-strings'

let env: TestServer
let uri: string
const owner: ShellOwner = { key: 'socket:1' }
const events: ShellOutputEvent[] = []
let services: ShellService[] = []
let previousSecret: string | undefined

function makeService(execArgv: string[] = []): ShellService {
  const service = new ShellService({
    launch: forkLauncher({ script: SCRIPT, runtimeVersion: 'test', execArgv }),
    clientSettings: (connectionId, appName) => {
      if (connectionId !== TEST_CONNECTION_ID) return Promise.reject(new Error('not connected'))
      return Promise.resolve({ uri, options: { appName } })
    },
    batchSize: () => 20,
    lockedTimeLimitMs: () => 0,
    allowNewConnections: false,
    emit: (_key, event) => events.push(event),
    runtimeVersion: 'test',
    graceMs: 500,
    startTimeoutMs: 30_000
  })
  services.push(service)
  return service
}

async function startSession(service: ShellService): Promise<string> {
  const { sessionId } = await service.start(owner, {
    connectionId: TEST_CONNECTION_ID,
    database: 'workerdb',
    locked: false
  })
  return sessionId
}

function run(service: ShellService, sessionId: string, code: string) {
  return service.evaluate(owner, { sessionId, runId: randomUUID(), code })
}

/** Shell code that tries to read a file and returns its content or the error code. */
function readFileCode(path: string): string {
  return `try { String(${PROCESS}.getBuiltinModule('fs').readFileSync(${JSON.stringify(path)})) } catch (e) { e.code }`
}

beforeAll(async () => {
  previousSecret = process.env[SECRET_VAR]
  process.env[SECRET_VAR] = 'parent-only-secret'
  mkdirSync(OUTSIDE_DIR, { recursive: true })
  writeFileSync(OUTSIDE_FILE, 'outside-content')
  await build({
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    resolve: { alias: { '@shared': join(REPO, 'src', 'shared') } },
    build: {
      ssr: join(REPO, 'src', 'main', 'services', 'shell', 'worker-entry.ts'),
      outDir: BUILD_DIR,
      emptyOutDir: true,
      target: 'node24',
      minify: false,
      rollupOptions: { output: { format: 'es', entryFileNames: 'shell-worker.mjs' } }
    }
  })
  env = await startTestServer()
  uri = env.server.getUri()
}, 120_000)

afterEach(() => {
  for (const service of services) service.closeAll()
  services = []
  events.length = 0
})

afterAll(async () => {
  if (previousSecret === undefined) delete process.env[SECRET_VAR]
  else process.env[SECRET_VAR] = previousSecret
  await env?.stop()
  rmSync(BUILD_DIR, { recursive: true, force: true })
  rmSync(OUTSIDE_DIR, { recursive: true, force: true })
})

describe('SmartShell worker process', () => {
  it('runs code against MongoDB', async () => {
    const service = makeService()
    const sessionId = await startSession(service)
    await run(service, sessionId, 'db.items.insertOne({ a: 1 })')
    const result = await run(service, sessionId, 'db.items.countDocuments()')
    expect(result.ok && result.value?.text).toBe('1')
  })

  it('kills a synchronous endless loop on Stop and starts a new process', async () => {
    const service = makeService()
    const sessionId = await startSession(service)
    expect(await run(service, sessionId, 'let kept = 1')).toMatchObject({ ok: true })
    const pid = await run(service, sessionId, `${PROCESS}.pid`)
    const looping = run(service, sessionId, 'while (true) {}')
    await new Promise((done) => setTimeout(done, 200))
    service.interrupt(owner, { sessionId })
    const stopped = await looping
    expect(stopped.ok).toBe(false)
    if (!stopped.ok) expect(stopped.error.mongroveCode).toBe(SHELL_ERROR_CODES.restarted)
    expect(events).toContainEqual(
      expect.objectContaining({ sessionId, kind: 'notice', code: SHELL_NOTICES.restarted })
    )
    const next = await run(service, sessionId, '1 + 1')
    expect(next.ok && next.value?.text).toBe('2')
    // A new process: the old state is gone.
    const newPid = await run(service, sessionId, `${PROCESS}.pid`)
    expect(newPid.ok && pid.ok && newPid.value?.text !== pid.value?.text).toBe(true)
    const kept = await run(service, sessionId, 'typeof kept')
    expect(kept.ok && kept.value?.text).toBe('undefined')
  })

  it("does not pass on the parent's environment", async () => {
    const service = makeService()
    const sessionId = await startSession(service)
    const keys = await run(service, sessionId, `Object.keys(${PROCESS}.env).join(',')`)
    expect(keys.ok).toBe(true)
    if (!keys.ok) return
    expect(keys.value?.text).not.toContain(SECRET_VAR)
    // Without the permission model the worker can read anywhere (the control case).
    const read = await run(service, sessionId, readFileCode(OUTSIDE_FILE))
    expect(read.ok && read.value?.text).toBe('outside-content')
  })

  it('runs the shell with code generation disabled, and code cannot reach process', async () => {
    const service = makeService(['--max-old-space-size=512', NO_CODEGEN])
    const sessionId = await startSession(service)
    for (const [code, expected] of [
      ['db.items.insertOne({ c: 3 }).acknowledged', 'true'],
      ['db.items.find({ c: 3 }).toArray().length', '1'],
      ['[3, 1, 2].sort((a, b) => a - b).join(",")', '1,2,3'],
      ['(async () => { await db.items.countDocuments({ c: 3 }); return "async" })()', 'async'],
      ['eval("20 + 22")', '42']
    ] as const) {
      const result = await run(service, sessionId, code)
      expect(result.ok ? result.value?.text : result.error, code).toBe(expected)
    }
    for (const code of [
      PROCESS,
      'print.constructor("return process")()',
      'db.getName.constructor("return globalThis")()'
    ]) {
      const result = await run(service, sessionId, code)
      expect(result.ok ? result.value : result.error.name, code).toBe('EvalError')
    }
    const completions = await service.complete(owner, { sessionId, code: 'db.items.fin' })
    expect(completions.map((item) => item.completion)).toContain('db.items.find')
  })

  it('cannot signal other processes', async () => {
    const service = makeService()
    const sessionId = await startSession(service)
    for (const code of [
      `${PROCESS}.kill(${PROCESS}.ppid, 0)`,
      `${PROCESS}._kill(${PROCESS}.ppid, 0)`
    ]) {
      const result = await run(service, sessionId, code)
      expect(result.ok ? 'signalled' : result.error.message, code).toMatch(/not allowed/)
    }
  })

  it('denies reading files outside the app with the permission model', async () => {
    // Without the code generation switch, to reach `process` and test the second line.
    const service = makeService(shellWorkerExecArgv(REPO).filter((flag) => flag !== NO_CODEGEN))
    const sessionId = await startSession(service)
    await run(service, sessionId, 'db.items.insertOne({ b: 2 })')
    const count = await run(service, sessionId, 'db.items.countDocuments({ b: 2 })')
    expect(count.ok && count.value?.text).toBe('1')
    const read = await run(service, sessionId, readFileCode(OUTSIDE_FILE))
    expect(read.ok && read.value?.text).toBe('ERR_ACCESS_DENIED')
    const write = await run(
      service,
      sessionId,
      `try { ${PROCESS}.getBuiltinModule('fs').writeFileSync(${JSON.stringify(join(BUILD_DIR, 'x.txt'))}, 'x'); 'written' } catch (e) { e.code }`
    )
    expect(write.ok && write.value?.text).toBe('ERR_ACCESS_DENIED')
    const spawn = await run(
      service,
      sessionId,
      `try { ${PROCESS}.getBuiltinModule('child_process').execFileSync(${JSON.stringify(process.execPath)}, ['-v']); 'spawned' } catch (e) { e.code }`
    )
    expect(spawn.ok && spawn.value?.text).toBe('ERR_ACCESS_DENIED')
  })
})
