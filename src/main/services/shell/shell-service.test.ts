import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fromIpc } from '@shared/bson-serialize'
import { SHELL_ERROR_CODES, SHELL_NOTICES, type ShellOutputEvent } from '@shared/types/shell'
import { startTestServer, TEST_CONNECTION_ID, type TestServer } from '../query/test-support'
import { ShellService, type ShellOwner, type ShellServiceDeps } from './shell-service'
import { runWorker } from './worker-host'
import type { MainToWorker, WorkerChannel, WorkerToMain } from './worker-protocol'

/**
 * An in-process worker: the real runtime and message loop, connected through a pair of
 * queues instead of a process. `kill` ends it like a dead process.
 */
function inProcessLauncher(): { launch: () => WorkerChannel; killed: number } {
  const stats = { killed: 0 }
  const launch = (): WorkerChannel => {
    const toMain: ((message: WorkerToMain) => void)[] = []
    const toWorker: ((message: MainToWorker) => void)[] = []
    const exits: (() => void)[] = []
    let dead = false
    const die = (): void => {
      if (dead) return
      dead = true
      for (const listener of exits) listener()
    }
    runWorker(
      {
        post: (message) => {
          // Structured clone, as a real process boundary would do.
          const copy = structuredClone(message)
          if (!dead) queueMicrotask(() => toMain.forEach((listener) => listener(copy)))
        },
        onMessage: (listener) => toWorker.push(listener),
        exit: die
      },
      'test'
    )
    return {
      send: (message) => {
        if (!dead) setImmediate(() => toWorker.forEach((listener) => listener(message)))
      },
      onMessage: (listener) => toMain.push(listener),
      onExit: (listener) => exits.push(listener),
      kill: () => {
        stats.killed++
        die()
      }
    }
  }
  return {
    launch,
    get killed() {
      return stats.killed
    }
  }
}

let env: TestServer
let uri: string
const DB = 'shelldb'
const owner: ShellOwner = { key: 'window:1' }
const events: ShellOutputEvent[] = []
let services: ShellService[] = []

function makeService(overrides: Partial<ShellServiceDeps> = {}): ShellService {
  const launcher = inProcessLauncher()
  const service = new ShellService({
    launch: launcher.launch,
    clientSettings: (connectionId, appName) => {
      if (connectionId !== TEST_CONNECTION_ID) return Promise.reject(new Error('not connected'))
      return Promise.resolve({ uri, options: { appName } })
    },
    batchSize: () => 20,
    lockedTimeLimitMs: () => 120000,
    allowNewConnections: true,
    emit: (_key, event) => events.push(event),
    runtimeVersion: 'test',
    graceMs: 300,
    ...overrides
  })
  services.push(service)
  return service
}

beforeAll(async () => {
  env = await startTestServer()
  uri = env.server.getUri()
  await env.client
    .db(DB)
    .collection('items')
    .insertMany(Array.from({ length: 30 }, (_, i) => ({ i })))
})

afterEach(() => {
  for (const service of services) service.closeAll()
  services = []
  events.length = 0
})

afterAll(async () => {
  await env?.stop()
})

async function run(service: ShellService, sessionId: string, code: string) {
  return service.evaluate(owner, { sessionId, runId: `r-${code.length}`, code })
}

describe('ShellService', () => {
  it('evaluates code, keeps variables and follows use', async () => {
    const service = makeService()
    const { sessionId, readOnly } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    expect(readOnly).toBe(false)
    expect(await run(service, sessionId, 'let x = 41')).toMatchObject({ ok: true })
    const sum = await run(service, sessionId, 'x + 1')
    expect(sum.ok && sum.value?.text).toBe('42')
    const used = await run(service, sessionId, 'use other')
    expect(used.database).toBe('other')
  })

  it('returns cursor batches as EJSON with hasMore, and prints', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    const result = await run(service, sessionId, 'print("hello"); db.items.find().sort({ i: 1 })')
    expect(result.ok).toBe(true)
    if (!result.ok || !result.value) throw new Error('no value')
    expect(result.value.type).toBe('Cursor')
    expect(result.value.hasMore).toBe(true)
    const docs = fromIpc<{ i: unknown }[]>(result.value.ejson!)
    expect(docs).toHaveLength(20)
    const printed = events.find((event) => event.kind === 'print')
    expect(printed && printed.kind === 'print' && printed.values[0]?.text).toBe('hello')
    const more = await run(service, sessionId, 'it')
    expect(more.ok && more.value?.hasMore).toBe(false)
  })

  it('reports errors without throwing', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    const result = await run(service, sessionId, 'db.items.aggregate([{ $nope: 1 }]).toArray()')
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.message).toMatch(/nope/i)
  })

  it('refuses writes when locked, including names built at run time', async () => {
    const service = makeService()
    const { sessionId, readOnly, timeLimitMs } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: true
    })
    expect(readOnly).toBe(true)
    expect(timeLimitMs).toBe(120000)
    for (const code of [
      'db.items.insertOne({ a: 1 })',
      'db.items["delete" + "Many"]({})',
      'db.runCommand({ ["dr" + "op"]: "items" })',
      'db.items.aggregate([{ $out: "copy" }]).toArray()',
      'db.getMongo()._serviceProvider.getRawClient()'
    ]) {
      const result = await run(service, sessionId, code)
      expect(result.ok, code).toBe(false)
      if (!result.ok) expect(result.error.mongroveCode, code).toBe(SHELL_ERROR_CODES.locked)
    }
    expect(await env.client.db(DB).collection('items').countDocuments()).toBe(30)
    expect(await env.client.db(DB).listCollections({ name: 'copy' }).toArray()).toHaveLength(0)
    const read = await run(service, sessionId, 'db.items.countDocuments()')
    expect(read.ok && read.value?.text).toBe('30')
  })

  it('applies a lock change to the running session', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: true
    })
    expect(service.setLocked(owner, { sessionId, locked: false }).readOnly).toBe(false)
    const result = await run(service, sessionId, 'db.scratch.insertOne({ a: 1 }).acknowledged')
    expect(result.ok && result.value?.text).toBe('true')
  })

  it('applies the time limit of locked shells unless the code sets one', async () => {
    const service = makeService({ lockedTimeLimitMs: () => 50 })
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: true
    })
    const slow = 'db.items.find({ $where: "sleep(20) || true" }).toArray()'
    const limited = await run(service, sessionId, slow)
    expect(limited.ok).toBe(false)
    if (!limited.ok) expect(limited.error.mongroveCode).toBe(SHELL_ERROR_CODES.timeLimit)
    const own = await run(
      service,
      sessionId,
      slow.replace('.toArray()', '.maxTimeMS(60000).toArray()')
    )
    expect(own.ok ? 'ok' : own.error).toBe('ok')
  })

  it('stops a slow server operation', async () => {
    const service = makeService({ graceMs: 5000 })
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    const pending = run(
      service,
      sessionId,
      'db.items.find({ $where: "sleep(1000) || true" }).toArray()'
    )
    await new Promise((resolve) => setTimeout(resolve, 300))
    service.interrupt(owner, { sessionId })
    const result = await pending
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.mongroveCode).toBe(SHELL_ERROR_CODES.interrupted)
    // The session goes on working after the interrupt.
    const after = await run(service, sessionId, '1 + 1')
    expect(after.ok && after.value?.text).toBe('2')
  })

  it('kills and restarts a worker that does not stop in time', async () => {
    const launcher = inProcessLauncher()
    // A worker whose interrupt never answers: drop the 'interrupt' messages.
    const deafLaunch = (): WorkerChannel => {
      const channel = launcher.launch()
      return { ...channel, send: (m) => (m.t === 'interrupt' ? undefined : channel.send(m)) }
    }
    const service = makeService({ launch: deafLaunch, graceMs: 200 })
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    await run(service, sessionId, 'let kept = 1')
    const pending = run(service, sessionId, 'sleep(3000)')
    await new Promise((resolve) => setTimeout(resolve, 100))
    service.interrupt(owner, { sessionId })
    const result = await pending
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.mongroveCode).toBe(SHELL_ERROR_CODES.restarted)
    expect(launcher.killed).toBe(1)
    expect(events).toContainEqual(
      expect.objectContaining({ kind: 'notice', code: SHELL_NOTICES.restarted })
    )
    // A new worker, without the old variables.
    const after = await run(service, sessionId, 'typeof kept')
    expect(after.ok && after.value?.text).toBe('undefined')
  })

  it('keeps sessions to their owner and runs one evaluation at a time', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    await expect(
      service.evaluate({ key: 'window:2' }, { sessionId, runId: 'x', code: '1' })
    ).rejects.toMatchObject({ code: SHELL_ERROR_CODES.notFound })
    const first = run(service, sessionId, 'sleep(200); 1')
    await expect(run(service, sessionId, '2')).rejects.toMatchObject({
      code: SHELL_ERROR_CODES.busy
    })
    expect((await first).ok).toBe(true)
    service.closeOwner(owner.key)
    expect(service.size).toBe(0)
  })

  it('fails to start on a closed connection', async () => {
    const service = makeService()
    await expect(
      service.start(owner, { connectionId: 'nope', database: DB, locked: false })
    ).rejects.toThrow()
    expect(service.size).toBe(0)
  })

  it('completes collection names and methods', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    const methods = await service.complete(owner, { sessionId, code: 'db.items.fin' })
    expect(methods.map((item) => item.completion)).toContain('db.items.find')
    const members = await service.complete(owner, { sessionId, code: 'db.' })
    expect(members.some((item) => item.completion.startsWith('db._'))).toBe(false)
    const fields = await service.complete(owner, { sessionId, code: 'db.items.find({ ' })
    expect(fields.map((item) => item.completion)).toContain('db.items.find({ i')
  })
})
