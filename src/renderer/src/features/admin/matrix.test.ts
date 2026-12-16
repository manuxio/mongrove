import { describe, expect, it, vi } from 'vitest'
import type { AdminGroup, Assignment, KnownUser } from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'
import {
  accessOf,
  cellToRequest,
  filterAccess,
  groupSubject,
  indexAssignments,
  inheritedAccess,
  memberCount,
  resolveSignInValues,
  sortGroups,
  suggestGroupId,
  sortUsers,
  userCell,
  userSubject,
  withAssignment,
  withLocalMembers,
  withoutSubject
} from './matrix'
import { createAdminStore, groupSavingKey, savingKey, type AdminApi } from './store'
import { shellGrantOf, shellSavingKey, withShellGrant } from './shell-grant'

function user(sub: string, name: string, extra: Partial<KnownUser> = {}): KnownUser {
  return {
    sub,
    name,
    isAdmin: false,
    lastSignInAt: null,
    groups: [],
    lastSignInGroups: [],
    smartShell: false,
    canUseShell: false,
    ...extra
  }
}

function group(id: string, name: string, extra: Partial<AdminGroup> = {}): AdminGroup {
  return {
    id,
    name,
    managed: true,
    isAdminGroup: false,
    providerNames: [],
    members: [],
    signInMembers: [],
    smartShell: false,
    ...extra
  }
}

function connection(id: string, name: string, host = 'localhost'): SavedConnection {
  return {
    config: { id, name, hosts: [{ host, port: 27017 }] },
    secrets: {}
  } as unknown as SavedConnection
}

const alice = user('alice-sub', 'Alice', { email: 'alice@example.test' })
const bob = user('bob-sub', 'Bob', {
  groups: [
    { id: 'dba', sources: ['signIn'] },
    { id: 'devs', sources: ['local'] }
  ],
  lastSignInGroups: ['dba']
})
const root = user('root-sub', 'Zed Root', { isAdmin: true })
const prod = connection('prod', 'Production', 'db1.internal')
const dev = connection('dev', 'Development')
const dba = group('dba', 'Database admins', { signInMembers: ['bob-sub'] })
const devs = group('devs', 'Developers', { members: ['bob-sub'] })
const seen = group('ops', 'ops', { managed: false, signInMembers: ['carol-sub'] })

const ALICE = userSubject('alice-sub')
const BOB = userSubject('bob-sub')
const DBA = groupSubject('dba')
const DEVS = groupSubject('devs')

describe('matrix', () => {
  const assignments: Assignment[] = [
    { subject: ALICE, connectionId: 'prod', access: 'read' },
    { subject: BOB, connectionId: 'dev', access: 'readwrite' },
    { subject: DBA, connectionId: 'prod', access: 'readwrite' },
    { subject: DEVS, connectionId: 'prod', access: 'read' },
    { subject: DEVS, connectionId: 'dev', access: 'read' }
  ]

  it('reads cells of users and groups, with none for missing assignments', () => {
    const index = indexAssignments(assignments)
    expect(accessOf(index, ALICE, 'prod')).toBe('read')
    expect(accessOf(index, BOB, 'dev')).toBe('readwrite')
    expect(accessOf(index, ALICE, 'dev')).toBe('none')
    expect(accessOf(index, DBA, 'prod')).toBe('readwrite')
    // A group and a user with the same name never collide.
    expect(accessOf(index, userSubject('dba'), 'prod')).toBe('none')
  })

  it('shows what groups add: the highest level wins, "via" names its groups', () => {
    const index = indexAssignments(assignments)
    expect(inheritedAccess(index, bob.groups, 'prod')).toEqual({
      access: 'readwrite',
      via: ['dba'],
      groups: [
        { id: 'dba', access: 'readwrite' },
        { id: 'devs', access: 'read' }
      ]
    })
    // Bob has no direct access to prod: the groups raise it to read & write (via dba).
    expect(userCell(index, bob, 'prod')).toMatchObject({
      direct: 'none',
      effective: 'readwrite',
      raisedByGroups: true
    })
    // On dev his direct read & write is higher than the group's read: no "via".
    expect(userCell(index, bob, 'dev')).toMatchObject({
      direct: 'readwrite',
      effective: 'readwrite',
      raisedByGroups: false
    })
    // Alice has no groups.
    expect(userCell(index, alice, 'prod')).toMatchObject({
      direct: 'read',
      effective: 'read',
      raisedByGroups: false
    })
  })

  it('sets, changes and removes one assignment', () => {
    const added = withAssignment(assignments, ALICE, 'dev', 'readwrite')
    expect(added).toHaveLength(6)
    const changed = withAssignment(added, ALICE, 'prod', 'readwrite')
    expect(changed[0]).toEqual({ subject: ALICE, connectionId: 'prod', access: 'readwrite' })
    const removed = withAssignment(changed, ALICE, 'prod', null)
    expect(
      removed.some(
        (a) =>
          a.subject.kind === 'user' && a.subject.sub === 'alice-sub' && a.connectionId === 'prod'
      )
    ).toBe(false)
    expect(withoutSubject(removed, ALICE)).toEqual(assignments.slice(1))
    expect(withoutSubject(assignments, DEVS)).toHaveLength(3)
    expect(cellToRequest('none')).toBeNull()
    expect(cellToRequest('read')).toBe('read')
  })

  it('replaces a group’s local members in the users’ groups, keeping sign-in ones', () => {
    const carol = user('carol-sub', 'Carol')
    const next = withLocalMembers([bob, carol], 'dba', ['carol-sub', 'bob-sub'])
    expect(next[0]?.groups).toEqual([
      { id: 'dba', sources: ['local', 'signIn'] },
      { id: 'devs', sources: ['local'] }
    ])
    expect(next[1]?.groups).toEqual([{ id: 'dba', sources: ['local'] }])
    const back = withLocalMembers(next, 'dba', [])
    expect(back[0]?.groups).toEqual(bob.groups)
    expect(back[1]?.groups).toEqual([])
    expect(memberCount(group('x', 'x', { members: ['a', 'b'], signInMembers: ['b', 'c'] }))).toBe(3)
  })

  it('search filters users, groups, connections, or several', () => {
    const users = [alice, bob, root]
    const groups = [dba, devs, seen]
    const connections = [prod, dev]
    // Unmanaged groups never get a row: they cannot be assigned.
    expect(filterAccess(users, groups, connections, '  ')).toEqual({
      users,
      rows: users,
      groupRows: [dba, devs],
      columns: connections
    })
    // Only a user matches: that user, against every connection.
    expect(filterAccess(users, groups, connections, 'ALICE@')).toEqual({
      users: [alice],
      rows: [alice],
      groupRows: [],
      columns: connections
    })
    // A group matches by name, and users by their groups.
    expect(filterAccess(users, groups, connections, 'developers')).toEqual({
      users: [],
      rows: [],
      groupRows: [devs],
      columns: connections
    })
    expect(filterAccess(users, groups, connections, 'devs').rows).toEqual([bob])
    // Only a connection matches (by host): every user and group, against that connection.
    expect(filterAccess(users, groups, connections, 'db1')).toEqual({
      users: [],
      rows: users,
      groupRows: [dba, devs],
      columns: [prod]
    })
    expect(filterAccess(users, groups, connections, 'nothing')).toEqual({
      users: [],
      rows: [],
      groupRows: [],
      columns: []
    })
  })

  it('sorts admins first, then by name; managed groups first, then by name', () => {
    expect(sortUsers([bob, root, alice], 'en').map((u) => u.sub)).toEqual([
      'root-sub',
      'alice-sub',
      'bob-sub'
    ])
    expect(sortGroups([seen, devs, dba], 'en').map((g) => g.id)).toEqual(['dba', 'devs', 'ops'])
  })
})

/** Rejects with a plain IpcError object, as `window.api` does (not an Error instance). */
function rejectWith<T>(error: unknown): Promise<T> {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- see above
  return Promise.reject(error)
}

const forbidden = { name: 'MongroveIpcError', code: 'errors:auth.forbidden', message: 'x' }

function fakeApi(overrides: Partial<AdminApi> = {}): AdminApi {
  return {
    listUsers: () => Promise.resolve([alice, bob]),
    listAssignments: () =>
      Promise.resolve([{ subject: ALICE, connectionId: 'prod', access: 'read' }]),
    listGroups: () => Promise.resolve([dba, devs]),
    addUser: (request) => Promise.resolve(user(request.sub, request.name ?? '')),
    removeUser: () => Promise.resolve(),
    setAssignment: () => Promise.resolve(),
    setShellGrant: () => Promise.resolve(),
    saveGroup: (request) => Promise.resolve(group(request.id, request.name)),
    deleteGroup: () => Promise.resolve(),
    setGroupMembers: (request) =>
      Promise.resolve(group(request.id, request.id, { members: [...request.members].sort() })),
    linkProviderName: (request) =>
      Promise.resolve(group(request.groupId, request.groupId, { providerNames: [request.value] })),
    ...overrides
  }
}

/** A promise that settles when `finish` is called. */
function deferred<T>(): { promise: Promise<T>; finish: (value: T) => void } {
  let finish: (value: T) => void = () => undefined
  const promise = new Promise<T>((resolve) => {
    finish = resolve
  })
  return { promise, finish }
}

describe('admin store', () => {
  it('loads users, assignments and groups', async () => {
    const store = createAdminStore(() => fakeApi())
    await store.getState().load()
    expect(store.getState().status).toBe('ready')
    expect(store.getState().users).toEqual([alice, bob])
    expect(store.getState().groups).toEqual([dba, devs])
  })

  it('records a load error', async () => {
    const store = createAdminStore(() => fakeApi({ listGroups: () => rejectWith(forbidden) }))
    await store.getState().load()
    expect(store.getState().status).toBe('error')
    expect(store.getState().loadError).toBe(forbidden)
  })

  it('changes a cell at once and keeps it when the server accepts', async () => {
    const pending = deferred<undefined>()
    const setAssignment = vi.fn(() => pending.promise)
    const store = createAdminStore(() => fakeApi({ setAssignment }))
    await store.getState().load()
    const done = store.getState().setAccess(DEVS, 'prod', 'readwrite')
    // Optimistic: changed and marked as saving before the server answers.
    expect(store.getState().assignments).toEqual([
      { subject: ALICE, connectionId: 'prod', access: 'read' },
      { subject: DEVS, connectionId: 'prod', access: 'readwrite' }
    ])
    expect(store.getState().saving[savingKey(DEVS, 'prod')]).toBe(true)
    pending.finish(undefined)
    await done
    expect(setAssignment).toHaveBeenCalledWith({
      subject: DEVS,
      connectionId: 'prod',
      access: 'readwrite'
    })
    expect(store.getState().saving).toEqual({})
    expect(store.getState().changeError).toBeNull()
  })

  it('rolls the cell back and keeps the error when the server refuses', async () => {
    const store = createAdminStore(() => fakeApi({ setAssignment: () => rejectWith(forbidden) }))
    await store.getState().load()
    await store.getState().setAccess(ALICE, 'prod', null)
    expect(store.getState().assignments).toEqual([
      { subject: ALICE, connectionId: 'prod', access: 'read' }
    ])
    await store.getState().setAccess(DBA, 'dev', 'read')
    expect(store.getState().assignments).toHaveLength(1)
    expect(store.getState().changeError).toBe(forbidden)
    expect(store.getState().saving).toEqual({})
  })

  it('adds and removes users (removing drops their assignments and memberships)', async () => {
    const store = createAdminStore(() => fakeApi())
    await store.getState().load()
    await store.getState().addUser({ sub: 'carol-sub', name: 'Carol' })
    expect(store.getState().users.map((u) => u.sub)).toEqual(['alice-sub', 'bob-sub', 'carol-sub'])
    await store.getState().removeUser('alice-sub')
    expect(store.getState().users.map((u) => u.sub)).toEqual(['bob-sub', 'carol-sub'])
    expect(store.getState().assignments).toEqual([])
    await store.getState().removeUser('bob-sub')
    expect(store.getState().groups.find((g) => g.id === 'devs')?.members).toEqual([])
  })
})

describe('admin store: groups', () => {
  it('creates a group optimistically and keeps the server’s version', async () => {
    const pending = deferred<AdminGroup>()
    const store = createAdminStore(() => fakeApi({ saveGroup: () => pending.promise }))
    await store.getState().load()
    const done = store.getState().saveGroup({ id: 'ops', name: 'Ops', description: 'On call' })
    expect(store.getState().groups.find((g) => g.id === 'ops')).toMatchObject({
      name: 'Ops',
      description: 'On call',
      managed: true
    })
    expect(store.getState().saving[groupSavingKey('ops')]).toBe(true)
    pending.finish(group('ops', 'Ops', { description: 'On call', isAdminGroup: true }))
    await done
    expect(store.getState().groups.find((g) => g.id === 'ops')?.isAdminGroup).toBe(true)
    expect(store.getState().saving).toEqual({})
  })

  it('rolls a refused create or rename back and rethrows', async () => {
    const store = createAdminStore(() => fakeApi({ saveGroup: () => rejectWith(forbidden) }))
    await store.getState().load()
    await expect(store.getState().saveGroup({ id: 'ops', name: 'Ops' })).rejects.toBe(forbidden)
    expect(store.getState().groups.map((g) => g.id)).toEqual(['dba', 'devs'])
    await expect(store.getState().saveGroup({ id: 'dba', name: 'Renamed' })).rejects.toBe(forbidden)
    expect(store.getState().groups[0]).toEqual(dba)
  })

  it('sets members optimistically, updates the users’ groups, rolls back on refusal', async () => {
    const pending = deferred<AdminGroup>()
    const listUsers = vi.fn(() => Promise.resolve([alice, bob]))
    const store = createAdminStore(() =>
      fakeApi({ setGroupMembers: () => pending.promise, listUsers })
    )
    await store.getState().load()
    const done = store.getState().setGroupMembers('devs', ['alice-sub', 'bob-sub'])
    expect(store.getState().groups.find((g) => g.id === 'devs')?.members).toEqual([
      'alice-sub',
      'bob-sub'
    ])
    expect(store.getState().users[0]?.groups).toEqual([{ id: 'devs', sources: ['local'] }])
    pending.finish(group('devs', 'Developers', { members: ['alice-sub', 'bob-sub'] }))
    await done
    // The users are reloaded: admin status may follow from an admin group.
    expect(listUsers).toHaveBeenCalledTimes(2)

    const refusing = createAdminStore(() =>
      fakeApi({ setGroupMembers: () => rejectWith(forbidden) })
    )
    await refusing.getState().load()
    await refusing.getState().setGroupMembers('devs', [])
    expect(refusing.getState().groups.find((g) => g.id === 'devs')?.members).toEqual(['bob-sub'])
    expect(refusing.getState().users[1]?.groups).toEqual(bob.groups)
    expect(refusing.getState().changeError).toBe(forbidden)
    expect(refusing.getState().saving).toEqual({})
  })

  it('deletes a group with its assignments; sign-in members keep it as unmanaged', async () => {
    const store = createAdminStore(() =>
      fakeApi({
        listAssignments: () =>
          Promise.resolve([
            { subject: DBA, connectionId: 'prod', access: 'read' },
            { subject: DEVS, connectionId: 'prod', access: 'read' }
          ])
      })
    )
    await store.getState().load()
    await store.getState().deleteGroup('devs')
    expect(store.getState().groups.map((g) => g.id)).toEqual(['dba'])
    expect(store.getState().assignments).toEqual([
      { subject: DBA, connectionId: 'prod', access: 'read' }
    ])
    await store.getState().deleteGroup('dba')
    expect(store.getState().groups).toEqual([
      { ...dba, name: 'dba', managed: false, members: [], signInMembers: ['bob-sub'] }
    ])
  })

  it('restores a group whose deletion is refused', async () => {
    const store = createAdminStore(() =>
      fakeApi({
        deleteGroup: () => rejectWith(forbidden),
        listAssignments: () =>
          Promise.resolve([{ subject: DEVS, connectionId: 'prod', access: 'read' }])
      })
    )
    await store.getState().load()
    await expect(store.getState().deleteGroup('devs')).rejects.toBe(forbidden)
    expect(store.getState().groups).toEqual([dba, devs])
    expect(store.getState().assignments).toEqual([
      { subject: DEVS, connectionId: 'prod', access: 'read' }
    ])
    expect(store.getState().users[1]?.groups).toEqual(bob.groups)
  })
})

describe('sign-in values', () => {
  const DN = 'CN=DBA,OU=Groups,DC=example,DC=com'

  it('resolves values like the server: provider names first, then valid ids', () => {
    const groups = [
      group('dba', 'DBA', { providerNames: [DN] }),
      group('ops', 'ops', { managed: false })
    ]
    expect(resolveSignInValues([DN, 'devs', 'ops', 'Domain Users'], groups)).toEqual([
      { value: DN, groupId: 'dba', managed: true },
      { value: 'devs', groupId: 'devs', managed: false },
      { value: 'ops', groupId: 'ops', managed: false },
      { value: 'Domain Users', groupId: null, managed: false }
    ])
  })

  it('suggests a valid, unique group id', () => {
    const none = new Set<string>()
    expect(suggestGroupId(DN, none)).toBe('dba')
    expect(suggestGroupId('/team/dba', none)).toBe('dba')
    expect(suggestGroupId('Domain Users', none)).toBe('domain-users')
    expect(suggestGroupId('Équipe Données', none)).toBe('equipe-donnees')
    expect(suggestGroupId('5E1F2C3A-0000-4B5A', none)).toBe('5e1f2c3a-0000-4b5a')
    expect(suggestGroupId('***', none)).toBe('group')
    expect(suggestGroupId(DN, new Set(['dba', 'dba-2']))).toBe('dba-3')
    expect(suggestGroupId('x'.repeat(100), new Set(['x'.repeat(64)]))).toBe(`${'x'.repeat(62)}-2`)
  })
})

describe('admin store: provider names', () => {
  const DN = 'CN=DBA,OU=Groups,DC=example,DC=com'
  const carol = user('carol-sub', 'Carol', { lastSignInGroups: [DN] })
  const fromSignIn = group(DN, DN, { managed: false, signInMembers: ['carol-sub'] })
  const api = (overrides: Partial<AdminApi> = {}): AdminApi =>
    fakeApi({
      listUsers: () => Promise.resolve([alice, bob, carol]),
      listGroups: () => Promise.resolve([dba, devs, fromSignIn]),
      ...overrides
    })

  it('links a sign-in value to a group at once and keeps it when the server accepts', async () => {
    const pending = deferred<AdminGroup>()
    const linkProviderName = vi.fn(() => pending.promise)
    const store = createAdminStore(() => api({ linkProviderName }))
    await store.getState().load()
    const done = store.getState().linkProviderName(DN, 'dba')
    // Optimistic: the value leaves "From sign-in", Carol joins dba from sign-in.
    expect(store.getState().groups.map((g) => g.id)).toEqual(['dba', 'devs'])
    expect(store.getState().groups[0]).toMatchObject({
      providerNames: [DN],
      signInMembers: ['bob-sub', 'carol-sub']
    })
    expect(store.getState().users[2]?.groups).toEqual([{ id: 'dba', sources: ['signIn'] }])
    expect(store.getState().saving[groupSavingKey('dba')]).toBe(true)
    pending.finish({ ...dba, providerNames: [DN], signInMembers: ['bob-sub', 'carol-sub'] })
    await done
    expect(linkProviderName).toHaveBeenCalledWith({ value: DN, groupId: 'dba' })
    expect(store.getState().groups.map((g) => g.id)).toEqual(['dba', 'devs'])
    expect(store.getState().saving).toEqual({})
    expect(store.getState().changeError).toBeNull()
  })

  it('rolls a refused link back and keeps the error', async () => {
    const taken = { name: 'MongroveIpcError', code: 'errors:admin.providerNameTaken', message: 'x' }
    const store = createAdminStore(() => api({ linkProviderName: () => rejectWith(taken) }))
    await store.getState().load()
    await store.getState().linkProviderName(DN, 'dba')
    expect(store.getState().groups).toEqual([dba, devs, fromSignIn])
    expect(store.getState().users[2]).toEqual(carol)
    expect(store.getState().changeError).toBe(taken)
    expect(store.getState().saving).toEqual({})
  })

  it('creates a group from a sign-in value, optimistically', async () => {
    const pending = deferred<AdminGroup>()
    const saveGroup = vi.fn(() => pending.promise)
    const created = group('dba-team', 'DBA team', {
      providerNames: [DN],
      signInMembers: ['carol-sub']
    })
    const listGroups = vi
      .fn<() => Promise<AdminGroup[]>>()
      .mockResolvedValueOnce([dba, devs, fromSignIn])
      .mockResolvedValue([dba, created, devs])
    const store = createAdminStore(() => api({ saveGroup, listGroups }))
    await store.getState().load()
    const done = store
      .getState()
      .saveGroup({ id: 'dba-team', name: 'DBA team', providerNames: [DN] })
    expect(store.getState().groups.map((g) => g.id)).toEqual(['dba', 'devs', 'dba-team'])
    expect(store.getState().groups[2]).toMatchObject({
      managed: true,
      providerNames: [DN],
      signInMembers: ['carol-sub']
    })
    expect(store.getState().users[2]?.groups).toEqual([{ id: 'dba-team', sources: ['signIn'] }])
    pending.finish(created)
    await done
    // The server's resolution is taken afterwards.
    expect(store.getState().groups.map((g) => g.id)).toEqual(['dba', 'dba-team', 'devs'])
  })

  it('rolls a refused create from a sign-in value back', async () => {
    const store = createAdminStore(() => api({ saveGroup: () => rejectWith(forbidden) }))
    await store.getState().load()
    await expect(
      store.getState().saveGroup({ id: 'dba-team', name: 'DBA team', providerNames: [DN] })
    ).rejects.toBe(forbidden)
    expect(store.getState().groups).toEqual([dba, devs, fromSignIn])
    expect(store.getState().users[2]).toEqual(carol)
    expect(store.getState().saving).toEqual({})
  })

  it('deleting a group lists its received provider names as "From sign-in" again', async () => {
    const linked = { ...dba, providerNames: [DN], signInMembers: ['bob-sub', 'carol-sub'] }
    const store = createAdminStore(() => api({ listGroups: () => Promise.resolve([linked, devs]) }))
    await store.getState().load()
    await store.getState().deleteGroup('dba')
    expect(store.getState().groups).toEqual([
      { ...dba, name: 'dba', managed: false, members: [], signInMembers: ['bob-sub'] },
      devs,
      fromSignIn
    ])
  })
})

describe('SmartShell grants', () => {
  it('computes the effective permission like the server: admin, own grant or a group', () => {
    const users = [alice, bob, root]
    const groups = [dba, devs, seen]
    let next = withShellGrant(users, groups, DEVS, true)
    expect(next.groups.find((g) => g.id === 'devs')?.smartShell).toBe(true)
    expect(next.users.map((u) => [u.sub, u.smartShell, u.canUseShell])).toEqual([
      ['alice-sub', false, false],
      ['bob-sub', false, true],
      ['root-sub', false, true]
    ])
    // Unmanaged entries cannot be granted.
    expect(withShellGrant(users, groups, groupSubject('ops'), true).groups[2]?.smartShell).toBe(
      false
    )
    next = withShellGrant(next.users, next.groups, ALICE, true)
    expect(next.users[0]).toMatchObject({ smartShell: true, canUseShell: true })
    next = withShellGrant(next.users, next.groups, DEVS, false)
    expect(next.users[1]).toMatchObject({ smartShell: false, canUseShell: false })
    expect(shellGrantOf(next.users, next.groups, ALICE)).toBe(true)
    expect(shellGrantOf(next.users, next.groups, DEVS)).toBe(false)
  })

  it('grants at once and rolls back a refusal', async () => {
    const setShellGrant = vi.fn(() => Promise.resolve())
    const store = createAdminStore(() => fakeApi({ setShellGrant }))
    await store.getState().load()
    const pending = store.getState().setShellGrant(BOB, true)
    expect(store.getState().users[1]).toMatchObject({ smartShell: true, canUseShell: true })
    expect(store.getState().saving[shellSavingKey(BOB)]).toBe(true)
    await pending
    expect(setShellGrant).toHaveBeenCalledWith({ subject: BOB, granted: true })
    expect(store.getState().saving).toEqual({})

    const refusing = createAdminStore(() => fakeApi({ setShellGrant: () => rejectWith(forbidden) }))
    await refusing.getState().load()
    await refusing.getState().setShellGrant(DBA, true)
    expect(refusing.getState().groups.find((g) => g.id === 'dba')?.smartShell).toBe(false)
    expect(refusing.getState().users[1]?.canUseShell).toBe(false)
    expect(refusing.getState().changeError).toBe(forbidden)
  })
})
