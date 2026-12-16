import { IPC } from '@shared/ipc-contract'
import type { AppInfo } from '@shared/types/settings'
import type { ShellStartResponse } from '@shared/types/shell'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type {
  MainToWorker,
  WorkerChannel,
  WorkerToMain
} from '../main/services/shell/worker-protocol'
import {
  ALICE,
  BOB,
  CAROL,
  connectionConfig,
  createTestApp,
  eventually,
  signIn,
  type TestApp
} from './test-support'

/**
 * SmartShell in server mode (features/smartshell.md, rule 6): the per-user permission, the
 * channel policy and the shells closed when the permission is revoked. Workers are fakes
 * that only answer start and close: the runtime itself is tested in the shell service.
 */

const CONNECTION_ID = 'c1'
let mongo: MongoMemoryServer
let test: TestApp

function fakeLauncher(): WorkerChannel {
  const listeners: ((message: WorkerToMain) => void)[] = []
  const exits: (() => void)[] = []
  let dead = false
  const post = (message: WorkerToMain): void => {
    if (!dead) setImmediate(() => listeners.forEach((listener) => listener(message)))
  }
  const die = (): void => {
    if (dead) return
    dead = true
    exits.forEach((listener) => listener())
  }
  return {
    send(message: MainToWorker) {
      if (message.t === 'init') post({ t: 'ready', runtimeVersion: 'test' })
      if (message.t === 'close') {
        post({ t: 'closed' })
        setImmediate(die)
      }
    },
    onMessage: (listener) => listeners.push(listener),
    onExit: (listener) => exits.push(listener),
    kill: die
  }
}

beforeAll(async () => {
  mongo = await MongoMemoryServer.create()
})

afterAll(async () => {
  await mongo.stop()
})

beforeEach(async () => {
  test = await createTestApp({}, { shellLauncher: fakeLauncher })
  const port = Number(new URL(mongo.getUri()).port)
  await test.app.connections.store.save(connectionConfig(CONNECTION_ID, port))
})

afterEach(async () => {
  await test.cleanup()
})

const START = { connectionId: CONNECTION_ID, database: 'test', locked: false }

describe('SmartShell permission in server mode', () => {
  it('refuses the shell channels to a user without the permission', async () => {
    const { app } = test
    await app.access.recordSignIn(BOB)
    await app.access.setAssignment('bob', CONNECTION_ID, 'readwrite')
    const bob = await signIn(app, BOB)
    await bob.call(IPC.connections.connect, { connectionId: CONNECTION_ID })
    expect(await bob.invoke(IPC.shell.start, START)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    expect(await bob.invoke(IPC.shell.close, { sessionId: 'x' })).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    const info = await bob.call<AppInfo>(IPC.app.getInfo)
    expect(info.user?.canUseShell).toBe(false)
  })

  it('a granted user with read access gets a read-only shell; revoking closes it at once', async () => {
    const { app } = test
    await app.access.recordSignIn(BOB)
    await app.access.setAssignment('bob', CONNECTION_ID, 'read')
    await app.access.setShellGrant({ kind: 'user', sub: 'bob' }, true)
    const bob = await signIn(app, BOB)
    expect(bob.user.canUseShell).toBe(true)
    await bob.call(IPC.connections.connect, { connectionId: CONNECTION_ID })
    const started = await bob.call<ShellStartResponse>(IPC.shell.start, START)
    expect(started.readOnly).toBe(true)
    expect(app.shell.size).toBe(1)

    await app.access.setShellGrant({ kind: 'user', sub: 'bob' }, false)
    expect(app.shell.size).toBe(0)
    // The session copy of the user follows, and the channels are refused from now on.
    expect(bob.user.canUseShell).toBe(false)
    expect(await bob.invoke(IPC.shell.start, START)).toMatchObject({
      ok: false,
      error: { code: 'errors:auth.forbidden' }
    })
    await eventually(() => expect(bob.socket.events('access:changed').length).toBeGreaterThan(0))
  })

  it('works through a group; removing the user from the group closes the shell', async () => {
    const { app } = test
    await app.access.recordSignIn(CAROL)
    await app.access.saveGroup({ id: 'devs', name: 'Developers' })
    await app.access.setGroupMembers('devs', ['carol'])
    await app.access.setAssignment({ kind: 'group', id: 'devs' }, CONNECTION_ID, 'readwrite')
    await app.access.setShellGrant({ kind: 'group', id: 'devs' }, true)
    const carol = await signIn(app, CAROL)
    await carol.call(IPC.connections.connect, { connectionId: CONNECTION_ID })
    const started = await carol.call<ShellStartResponse>(IPC.shell.start, START)
    expect(started.readOnly).toBe(false)
    expect(app.shell.size).toBe(1)

    // Removing the grant of another subject changes nothing for Carol.
    await app.access.recordSignIn(BOB)
    await app.access.setShellGrant({ kind: 'user', sub: 'bob' }, true)
    await app.access.setShellGrant({ kind: 'user', sub: 'bob' }, false)
    expect(app.shell.size).toBe(1)

    await app.access.setGroupMembers('devs', [])
    expect(app.shell.size).toBe(0)
  })

  it('admins always have it, without a grant', async () => {
    const { app } = test
    const alice = await signIn(app, ALICE)
    expect(alice.user.canUseShell).toBe(true)
    await alice.call(IPC.connections.connect, { connectionId: CONNECTION_ID })
    await alice.call<ShellStartResponse>(IPC.shell.start, START)
    expect(app.shell.size).toBe(1)
    // Only admins may grant.
    const bob = await signIn(app, BOB)
    expect(
      await bob.invoke(IPC.admin.setShellGrant, {
        subject: { kind: 'user', sub: 'bob' },
        granted: true
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:auth.forbidden' } })
    await alice.call(IPC.admin.setShellGrant, {
      subject: { kind: 'user', sub: 'bob' },
      granted: true
    })
    expect(app.access.canUseShell('bob')).toBe(true)
    expect(
      await alice.invoke(IPC.admin.setShellGrant, {
        subject: { kind: 'user', sub: 'bob' },
        granted: 'yes'
      })
    ).toMatchObject({ ok: false, error: { code: 'errors:ipc.invalidRequest' } })
  })
})
