import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fromIpc } from '@shared/bson-serialize'
import {
  MAX_SHELL_PRINTED_VALUES_PER_RUN,
  SHELL_ERROR_CODES,
  SHELL_NOTICES,
  type ShellOutputEvent
} from '@shared/types/shell'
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

/** A worker that prints past the limits on every run, as code escaping the runtime could. */
function floodingLauncher(): WorkerChannel {
  const toMain: ((message: WorkerToMain) => void)[] = []
  const post = (message: WorkerToMain): void => toMain.forEach((listener) => listener(message))
  return {
    send: (message) => {
      setImmediate(() => {
        if (message.t === 'init') post({ t: 'ready', runtimeVersion: 'test' })
        if (message.t !== 'eval') return
        const value = { type: null, ejson: null, text: 'x', truncated: false }
        for (let i = 0; i < MAX_SHELL_PRINTED_VALUES_PER_RUN + 50; i++) {
          post({ t: 'print', id: message.id, values: [value] })
        }
        post({
          t: 'result',
          id: message.id,
          response: { ok: true, value: null, database: DB, durationMs: 1 }
        })
      })
    },
    onMessage: (listener) => toMain.push(listener),
    onExit: () => undefined,
    kill: () => undefined
  }
}

const SHELL_USER = 'shelluser'
const SHELL_PASSWORD = 'Sh3ll-Secret-Passw0rd'

/**
 * Shell code that walks every object reachable from the shell's globals and a few results
 * (own keys, symbols, prototype getters) and reports whether a string holds the password.
 */
const CRAWL_CODE = `(() => {
  const roots = [db, db.getMongo(), db.items, db.items.find(), db.getMongo().startSession(), rs, sh]
  try { roots.push(db.items.initializeOrderedBulkOp()) } catch (e) {}
  const seen = new Set()
  const queue = roots.map((value) => [value, 'root'])
  while (queue.length > 0 && seen.size < 20000) {
    const [value, path] = queue.shift()
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) continue
    if (seen.has(value)) continue
    seen.add(value)
    const keys = new Set()
    let level = value
    for (let depth = 0; level && depth < 6; depth++) {
      if (level === Object.prototype || level === Function.prototype) break
      try { for (const key of Reflect.ownKeys(level)) keys.add(key) } catch (e) {}
      try { level = Object.getPrototypeOf(level) } catch (e) { level = null }
    }
    for (const key of keys) {
      let item
      try { item = value[key] } catch (e) { continue }
      if (typeof item === 'string' && item.includes(${JSON.stringify(SHELL_PASSWORD)})) {
        return 'found at ' + path + '.' + String(key)
      }
      if (item !== null && (typeof item === 'object' || typeof item === 'function')) {
        queue.push([item, path + '.' + String(key)])
      }
    }
  }
  return 'clean ' + seen.size
})()`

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
      'db.items.aggregate([{ $out: "copy" }]).toArray()'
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

  it('reports why a worker did not start and logs it without credentials', async () => {
    const logged: string[] = []
    /** A worker that answers `init` with a message, dies, or never answers. */
    const failing = (how: 'initError' | 'exit' | 'silent') => (): WorkerChannel => {
      const toMain: ((message: WorkerToMain) => void)[] = []
      const exits: (() => void)[] = []
      return {
        send: () => {
          setImmediate(() => {
            if (how === 'exit') exits.forEach((listener) => listener())
            if (how !== 'initError') return
            const message = 'connect ERR_ACCESS_DENIED\nmongodb://joe:s3cret@db1/'
            toMain.forEach((listener) => listener({ t: 'initError', message }))
          })
        },
        onMessage: (listener) => toMain.push(listener),
        onExit: (listener) => exits.push(listener),
        kill: () => undefined
      }
    }
    for (const [how, code] of [
      ['initError', SHELL_ERROR_CODES.startFailed],
      ['exit', SHELL_ERROR_CODES.processExited],
      ['silent', SHELL_ERROR_CODES.startTimeout]
    ] as const) {
      const service = makeService({
        launch: failing(how),
        startTimeoutMs: 100,
        log: (message) => logged.push(message)
      })
      await expect(
        service.start(owner, { connectionId: TEST_CONNECTION_ID, database: DB, locked: false })
      ).rejects.toMatchObject({ code })
    }
    expect(logged).toHaveLength(3)
    expect(logged[0]).toContain('connect ERR_ACCESS_DENIED mongodb://***@db1/')
    expect(logged.join()).not.toContain('s3cret')
  })

  it('keeps the driver and the credentials out of reach, read-only or not', async () => {
    await env.client.db('admin').command({
      createUser: SHELL_USER,
      pwd: SHELL_PASSWORD,
      roles: [{ role: 'root', db: 'admin' }]
    })
    try {
      const service = makeService({
        clientSettings: (_connectionId, appName) =>
          Promise.resolve({
            uri,
            options: {
              appName,
              auth: { username: SHELL_USER, password: SHELL_PASSWORD },
              authSource: 'admin'
            }
          })
      })
      for (const locked of [true, false]) {
        const { sessionId } = await service.start(owner, {
          connectionId: TEST_CONNECTION_ID,
          database: DB,
          locked
        })
        // The session is really authenticated with the user.
        const status = await run(
          service,
          sessionId,
          'db.runCommand({ connectionStatus: 1 }).authInfo.authenticatedUsers[0].user'
        )
        expect(status.ok && status.value?.text).toBe(SHELL_USER)
        for (const [code, expected] of [
          ['typeof db.getMongo()._serviceProvider.mongoClient', 'undefined'],
          ['typeof db.getMongo()._serviceProvider.currentClientOptions', 'undefined'],
          [
            // shell-api's own wrapper keeps the provider it was given under a symbol.
            `const sp = db.getMongo()._serviceProvider
            Object.getOwnPropertySymbols(sp).map((key) => typeof sp[key].mongoClient).join()`,
            'undefined'
          ],
          [
            `const original = db.getMongo()._serviceProvider[Symbol.for('@@mongosh.originalServiceProvider')]
            String(Object.getPrototypeOf(original)) + ' ' + Object.getOwnPropertySymbols(original).length`,
            'null 0'
          ],
          ['typeof db.getMongo()._serviceProvider.getRawClient().db', 'undefined'],
          ['typeof db.items.find()._cursor.client', 'undefined'],
          ['typeof db.getMongo().startSession()._session.client', 'undefined']
        ] as const) {
          const result = await run(service, sessionId, code)
          expect(result.ok ? result.value?.text : result.error, code).toBe(expected)
        }
        // Callbacks given to the driver get shields too.
        const callback = await run(
          service,
          sessionId,
          `(async () => {
            let seen = 'not called'
            try {
              await db.getMongo().startSession()._session.withTransaction(async (s) => { seen = typeof s.client })
            } catch (e) {}
            return seen
          })()`
        )
        expect(
          callback.ok ? callback.value?.text : callback.error.message,
          'withTransaction'
        ).toMatch(/^undefined$/)
        // A walk over everything reachable from the shell's objects never meets the password.
        const walk = await run(service, sessionId, CRAWL_CODE)
        expect(walk.ok ? walk.value?.text : walk.error).toMatch(/^clean \d+$/)
      }
    } finally {
      await env.client.db('admin').command({ dropUser: SHELL_USER })
    }
  })

  it('blocks writes through the raw driver while read-only', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: true
    })
    for (const code of [
      'db.items.find()._cursor.client.db("shelldb").collection("items").insertOne({ raw: 1 })',
      'db.getMongo()._serviceProvider.mongoClient.db("shelldb").collection("items").insertOne({ raw: 1 })',
      'db.getMongo()._serviceProvider.getRawClient().db("shelldb").collection("items").insertOne({ raw: 1 })',
      'db.getMongo().startSession()._session.client.db("admin").command({ createUser: "evil", pwd: "x", roles: [] })',
      'Object.getPrototypeOf(db.getMongo()._serviceProvider).constructor.connect("mongodb://x")',
      'db.getMongo()._serviceProvider[Symbol.for("@@mongosh.originalServiceProvider")].mongoClient.db("shelldb").collection("items").insertOne({ raw: 1 })',
      'db.items.find()._cursor.constructor'
    ]) {
      const result = await run(service, sessionId, code)
      // Refused (no such member to call), or nothing to show.
      expect(result.ok ? (result.value?.text ?? 'nothing') : 'failed', code).toMatch(
        /^(nothing|failed|undefined)$/
      )
    }
    expect(await env.client.db(DB).collection('items').countDocuments({ raw: 1 })).toBe(0)
    const users = await env.client.db('admin').command({ usersInfo: 'evil' })
    expect(users['users']).toEqual([])
  })

  it('stops a run that prints too much', async () => {
    const service = makeService()
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    const result = await run(
      service,
      sessionId,
      `for (let i = 0; i < ${MAX_SHELL_PRINTED_VALUES_PER_RUN + 10}; i++) print(i)`
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.mongroveCode).toBe(SHELL_ERROR_CODES.outputLimit)
    const printed = events.filter((event) => event.kind === 'print')
    expect(printed.flatMap((event) => (event.kind === 'print' ? event.values : []))).toHaveLength(
      MAX_SHELL_PRINTED_VALUES_PER_RUN
    )
    const next = await run(service, sessionId, 'print("again"); 1')
    expect(next.ok).toBe(true)
  })

  it('drops the output of a worker that ignores the limits', async () => {
    const service = new ShellService({
      launch: floodingLauncher,
      clientSettings: (_connectionId, appName) => Promise.resolve({ uri, options: { appName } }),
      batchSize: () => 20,
      lockedTimeLimitMs: () => 0,
      allowNewConnections: true,
      emit: (_key, event) => events.push(event),
      runtimeVersion: 'test'
    })
    services.push(service)
    const { sessionId } = await service.start(owner, {
      connectionId: TEST_CONNECTION_ID,
      database: DB,
      locked: false
    })
    const result = await run(service, sessionId, 'flood')
    expect(result.ok).toBe(true)
    const printed = events.filter((event) => event.kind === 'print')
    expect(printed).toHaveLength(MAX_SHELL_PRINTED_VALUES_PER_RUN)
    expect(events.filter((event) => event.kind === 'notice')).toEqual([
      expect.objectContaining({ code: SHELL_NOTICES.outputLimit })
    ])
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
