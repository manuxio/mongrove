import { describe, expect, it, vi } from 'vitest'
import type { Assignment, KnownUser } from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'
import {
  accessOf,
  cellToRequest,
  filterAccess,
  indexAssignments,
  sortUsers,
  withAssignment,
  withoutUser
} from './matrix'
import { createAdminStore, savingKey, type AdminApi } from './store'

function user(sub: string, name: string, extra: Partial<KnownUser> = {}): KnownUser {
  return { sub, name, isAdmin: false, lastSignInAt: null, ...extra }
}

function connection(id: string, name: string, host = 'localhost'): SavedConnection {
  return {
    config: { id, name, hosts: [{ host, port: 27017 }] },
    secrets: {}
  } as unknown as SavedConnection
}

const alice = user('alice-sub', 'Alice', { email: 'alice@example.test' })
const bob = user('bob-sub', 'Bob')
const root = user('root-sub', 'Zed Root', { isAdmin: true })
const prod = connection('prod', 'Production', 'db1.internal')
const dev = connection('dev', 'Development')

describe('matrix', () => {
  const assignments: Assignment[] = [
    { sub: 'alice-sub', connectionId: 'prod', access: 'read' },
    { sub: 'bob-sub', connectionId: 'dev', access: 'readwrite' }
  ]

  it('reads cells, with none for missing assignments', () => {
    const index = indexAssignments(assignments)
    expect(accessOf(index, 'alice-sub', 'prod')).toBe('read')
    expect(accessOf(index, 'bob-sub', 'dev')).toBe('readwrite')
    expect(accessOf(index, 'alice-sub', 'dev')).toBe('none')
  })

  it('sets, changes and removes one assignment', () => {
    const added = withAssignment(assignments, 'alice-sub', 'dev', 'readwrite')
    expect(added).toHaveLength(3)
    const changed = withAssignment(added, 'alice-sub', 'prod', 'readwrite')
    expect(changed[0]).toEqual({ sub: 'alice-sub', connectionId: 'prod', access: 'readwrite' })
    const removed = withAssignment(changed, 'alice-sub', 'prod', null)
    expect(removed.some((a) => a.sub === 'alice-sub' && a.connectionId === 'prod')).toBe(false)
    expect(withoutUser(removed, 'alice-sub')).toEqual([assignments[1]])
    expect(cellToRequest('none')).toBeNull()
    expect(cellToRequest('read')).toBe('read')
  })

  it('search filters users, connections, or both', () => {
    const users = [alice, bob, root]
    const connections = [prod, dev]
    expect(filterAccess(users, connections, '  ')).toEqual({
      users,
      rows: users,
      columns: connections
    })
    // Only a user matches: that user, against every connection.
    expect(filterAccess(users, connections, 'ALICE@')).toEqual({
      users: [alice],
      rows: [alice],
      columns: connections
    })
    // Only a connection matches (by host): every user, against that connection.
    expect(filterAccess(users, connections, 'db1')).toEqual({
      users: [],
      rows: users,
      columns: [prod]
    })
    expect(filterAccess(users, connections, 'nothing')).toEqual({
      users: [],
      rows: [],
      columns: []
    })
  })

  it('sorts admins first, then by name', () => {
    expect(sortUsers([bob, root, alice], 'en').map((u) => u.sub)).toEqual([
      'root-sub',
      'alice-sub',
      'bob-sub'
    ])
  })
})

/** Rejects with a plain IpcError object, as `window.api` does (not an Error instance). */
function rejectWith<T>(error: unknown): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- see above
  return Promise.reject(error)
}

function fakeApi(overrides: Partial<AdminApi> = {}): AdminApi {
  return {
    listUsers: () => Promise.resolve([alice, bob]),
    listAssignments: () =>
      Promise.resolve([{ sub: 'alice-sub', connectionId: 'prod', access: 'read' }]),
    addUser: (request) => Promise.resolve(user(request.sub, request.name ?? '')),
    removeUser: () => Promise.resolve(),
    setAssignment: () => Promise.resolve(),
    ...overrides
  }
}

describe('admin store', () => {
  it('loads users and assignments', async () => {
    const store = createAdminStore(() => fakeApi())
    await store.getState().load()
    expect(store.getState().status).toBe('ready')
    expect(store.getState().users).toEqual([alice, bob])
  })

  it('records a load error', async () => {
    const error = { name: 'MongroveIpcError', code: 'errors:auth.forbidden', message: 'x' }
    const store = createAdminStore(() => fakeApi({ listUsers: () => rejectWith(error) }))
    await store.getState().load()
    expect(store.getState().status).toBe('error')
    expect(store.getState().loadError).toBe(error)
  })

  it('changes a cell at once and keeps it when the server accepts', async () => {
    let finish: () => void = () => undefined
    const setAssignment = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const store = createAdminStore(() => fakeApi({ setAssignment }))
    await store.getState().load()
    const done = store.getState().setAccess('alice-sub', 'prod', 'readwrite')
    // Optimistic: changed and marked as saving before the server answers.
    expect(store.getState().assignments).toEqual([
      { sub: 'alice-sub', connectionId: 'prod', access: 'readwrite' }
    ])
    expect(store.getState().saving[savingKey('alice-sub', 'prod')]).toBe(true)
    finish()
    await done
    expect(setAssignment).toHaveBeenCalledWith({
      sub: 'alice-sub',
      connectionId: 'prod',
      access: 'readwrite'
    })
    expect(store.getState().saving).toEqual({})
    expect(store.getState().changeError).toBeNull()
  })

  it('rolls the cell back and keeps the error when the server refuses', async () => {
    const error = { name: 'MongroveIpcError', code: 'errors:auth.forbidden', message: 'x' }
    const store = createAdminStore(() => fakeApi({ setAssignment: () => rejectWith(error) }))
    await store.getState().load()
    await store.getState().setAccess('alice-sub', 'prod', null)
    expect(store.getState().assignments).toEqual([
      { sub: 'alice-sub', connectionId: 'prod', access: 'read' }
    ])
    await store.getState().setAccess('bob-sub', 'dev', 'read')
    expect(store.getState().assignments).toHaveLength(1)
    expect(store.getState().changeError).toBe(error)
    expect(store.getState().saving).toEqual({})
  })

  it('adds and removes users (removing drops their assignments)', async () => {
    const store = createAdminStore(() => fakeApi())
    await store.getState().load()
    await store.getState().addUser({ sub: 'carol-sub', name: 'Carol' })
    expect(store.getState().users.map((u) => u.sub)).toEqual(['alice-sub', 'bob-sub', 'carol-sub'])
    await store.getState().removeUser('alice-sub')
    expect(store.getState().users.map((u) => u.sub)).toEqual(['bob-sub', 'carol-sub'])
    expect(store.getState().assignments).toEqual([])
  })
})
