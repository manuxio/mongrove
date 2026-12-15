import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ACCESS_FILE, AccessStore } from './access-store'

let dir: string
const admins = new Set(['alice'])

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-access-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('AccessStore', () => {
  it('persists users and assignments across reloads', async () => {
    const store = new AccessStore(dir, admins)
    await store.load()
    const now = new Date('2026-12-01T10:00:00Z')
    await store.recordSignIn({ sub: 'bob', name: 'Bob', email: 'bob@example.com' }, now)
    await store.addUser('carol', 'Carol')
    await store.setAssignment('bob', 'c1', 'read')
    await store.setAssignment('carol', 'c1', 'readwrite')

    const reloaded = new AccessStore(dir, admins)
    await reloaded.load()
    expect(reloaded.listUsers()).toEqual([
      { sub: 'alice', name: 'alice', isAdmin: true, lastSignInAt: null, groups: [] },
      {
        sub: 'bob',
        name: 'Bob',
        email: 'bob@example.com',
        isAdmin: false,
        lastSignInAt: now.toISOString(),
        groups: []
      },
      { sub: 'carol', name: 'Carol', isAdmin: false, lastSignInAt: null, groups: [] }
    ])
    expect(reloaded.listAssignments()).toEqual([
      { subject: { kind: 'user', sub: 'bob' }, connectionId: 'c1', access: 'read' },
      { subject: { kind: 'user', sub: 'carol' }, connectionId: 'c1', access: 'readwrite' }
    ])
    expect(reloaded.accessFor('bob', 'c1')).toBe('read')
    expect(reloaded.accessFor('bob', 'c2')).toBeNull()
    expect(reloaded.accessFor('alice', 'anything')).toBe('readwrite')
  })

  it('reports affected users and removes assignments', async () => {
    const store = new AccessStore(dir, admins)
    await store.addUser('bob')
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs]))
    await store.setAssignment('bob', 'c1', 'read')
    await store.setAssignment('bob', 'c1', 'read') // unchanged: no event
    await store.setAssignment('bob', 'c1', 'readwrite')
    await store.setAssignment('bob', 'c1', null)
    expect(changes).toEqual([['bob'], ['bob'], ['bob']])

    await store.setAssignment('bob', 'c2', 'read')
    await store.removeConnection('c2')
    expect(store.listAssignments()).toEqual([])
    await store.setAssignment('bob', 'c3', 'read')
    await store.removeUser('bob')
    expect(store.listUsers().map((u) => u.sub)).toEqual(['alice'])
    expect(store.listAssignments()).toEqual([])
  })

  it('refuses to edit admins and unknown users', async () => {
    const store = new AccessStore(dir, admins)
    await expect(store.setAssignment('alice', 'c1', 'read')).rejects.toThrow()
    await expect(store.removeUser('alice')).rejects.toThrow()
    await expect(store.addUser('alice')).rejects.toThrow()
    await expect(store.setAssignment('nobody', 'c1', 'read')).rejects.toThrow('Unknown user')
    await expect(store.removeUser('nobody')).rejects.toThrow('Unknown user')
  })

  it('keeps the previous state when the file cannot be written', async () => {
    const store = new AccessStore(join(dir, 'file-not-folder'), admins)
    await writeFile(join(dir, 'file-not-folder'), 'x')
    await expect(store.addUser('bob')).rejects.toThrow()
    expect(store.listUsers().map((u) => u.sub)).toEqual(['alice'])
  })

  it('skips invalid entries of a corrupted file', async () => {
    await writeFile(
      join(dir, ACCESS_FILE),
      JSON.stringify({
        users: [{ sub: 'bob' }, { sub: '' }, { name: 'x' }, { sub: 'bob' }],
        assignments: [
          { sub: 'bob', connectionId: 'c1', access: 'admin' },
          { sub: 'bob', connectionId: 'c2', access: 'read' }
        ]
      })
    )
    const store = new AccessStore(dir, admins)
    await store.load()
    expect(store.listUsers().map((u) => u.sub)).toEqual(['alice', 'bob'])
    expect(store.listAssignments()).toEqual([
      { subject: { kind: 'user', sub: 'bob' }, connectionId: 'c2', access: 'read' }
    ])
    expect(JSON.parse(await readFile(join(dir, ACCESS_FILE), 'utf8'))).toBeTruthy()
  })

  it('migrates a version 1 file (user-only assignments) and writes version 2', async () => {
    await writeFile(
      join(dir, ACCESS_FILE),
      JSON.stringify({
        version: 1,
        users: [
          { sub: 'bob', name: 'Bob', lastSignInAt: '2026-11-01T00:00:00.000Z' },
          { sub: 'carol', name: 'Carol', email: 'carol@example.com', lastSignInAt: null }
        ],
        assignments: [
          { sub: 'bob', connectionId: 'c1', access: 'read' },
          { sub: 'carol', connectionId: 'c1', access: 'readwrite' },
          { sub: 'bob', connectionId: 'c1', access: 'readwrite' }
        ]
      })
    )
    const store = new AccessStore(dir, admins)
    await store.load()
    expect(store.listAssignments()).toEqual([
      { subject: { kind: 'user', sub: 'bob' }, connectionId: 'c1', access: 'read' },
      { subject: { kind: 'user', sub: 'carol' }, connectionId: 'c1', access: 'readwrite' }
    ])
    expect(store.listGroups()).toEqual([])
    expect(store.getUser('carol')).toMatchObject({ email: 'carol@example.com', groups: [] })
    expect(store.accessFor('bob', 'c1')).toBe('read')

    // The next write stores version 2, which loads back unchanged.
    await store.saveGroup({ id: 'dba', name: 'DBA' })
    const written = JSON.parse(await readFile(join(dir, ACCESS_FILE), 'utf8')) as {
      version: number
      assignments: unknown[]
    }
    expect(written.version).toBe(2)
    expect(written.assignments[0]).toEqual({
      subject: { kind: 'user', sub: 'bob' },
      connectionId: 'c1',
      access: 'read'
    })
    const reloaded = new AccessStore(dir, admins)
    await reloaded.load()
    expect(reloaded.listAssignments()).toEqual(store.listAssignments())
    expect(reloaded.listGroups().map((g) => g.id)).toEqual(['dba'])
  })
})

describe('AccessStore groups', () => {
  const at = new Date('2026-12-01T10:00:00Z')

  async function storeWithUsers(adminGroups: Set<string> = new Set()): Promise<AccessStore> {
    const store = new AccessStore(dir, admins, adminGroups)
    await store.load()
    await store.recordSignIn({ sub: 'bob', name: 'Bob', groups: ['devs'] }, at)
    await store.recordSignIn({ sub: 'carol', name: 'Carol', groups: ['dba', 'devs'] }, at)
    await store.recordSignIn({ sub: 'dave', name: 'Dave' }, at)
    return store
  }

  it('effective access is the highest of the user and all their groups', async () => {
    const store = await storeWithUsers()
    await store.saveGroup({ id: 'devs', name: 'Developers' })
    await store.saveGroup({ id: 'dba', name: 'DBA' })
    await store.setAssignment({ kind: 'group', id: 'devs' }, 'c1', 'read')
    await store.setAssignment({ kind: 'group', id: 'dba' }, 'c1', 'readwrite')
    await store.setAssignment('bob', 'c1', 'readwrite')
    await store.setAssignment('carol', 'c2', 'read')

    // Bob: direct read & write beats the group's read.
    expect(store.accessFor('bob', 'c1')).toBe('readwrite')
    // Carol: read from devs, read & write from dba: the highest wins.
    expect(store.accessFor('carol', 'c1')).toBe('readwrite')
    expect(store.accessFor('carol', 'c2')).toBe('read')
    // Dave: no groups, no assignments.
    expect(store.accessFor('dave', 'c1')).toBeNull()

    await store.setAssignment('bob', 'c1', null)
    expect(store.accessFor('bob', 'c1')).toBe('read')
  })

  it('membership is the union of the sign-in claim and the local members', async () => {
    const store = await storeWithUsers()
    await store.saveGroup({ id: 'dba', name: 'DBA', description: 'Database admins' })
    await store.setAssignment({ kind: 'group', id: 'dba' }, 'c1', 'read')
    expect(store.accessFor('dave', 'c1')).toBeNull()
    await store.setGroupMembers('dba', ['dave', 'carol'])
    expect(store.accessFor('dave', 'c1')).toBe('read')
    expect(store.groupRefsOf('carol')).toEqual([
      { id: 'dba', sources: ['local', 'signIn'] },
      { id: 'devs', sources: ['signIn'] }
    ])
    expect(store.getUser('dave')?.groups).toEqual([{ id: 'dba', sources: ['local'] }])
    expect(store.getGroup('dba')).toEqual({
      id: 'dba',
      name: 'DBA',
      description: 'Database admins',
      managed: true,
      isAdminGroup: false,
      members: ['carol', 'dave'],
      signInMembers: ['carol']
    })
    await expect(store.setGroupMembers('dba', ['nobody'])).rejects.toThrow('Unknown user')
    await expect(store.setGroupMembers('ghosts', [])).rejects.toThrow('Unknown group')
  })

  it('lists claim groups nobody created as unmanaged; they still match', async () => {
    const store = await storeWithUsers()
    expect(store.listGroups()).toEqual([
      {
        id: 'dba',
        name: 'dba',
        managed: false,
        isAdminGroup: false,
        members: [],
        signInMembers: ['carol']
      },
      {
        id: 'devs',
        name: 'devs',
        managed: false,
        isAdminGroup: false,
        members: [],
        signInMembers: ['bob', 'carol']
      }
    ])
    // Assignments need a managed group…
    await expect(store.setAssignment({ kind: 'group', id: 'devs' }, 'c1', 'read')).rejects.toThrow(
      'Unknown group'
    )
    // …and creating it applies to its claim members at once, without a new sign-in.
    await store.saveGroup({ id: 'devs', name: 'Developers' })
    await store.setAssignment({ kind: 'group', id: 'devs' }, 'c1', 'read')
    expect(store.accessFor('bob', 'c1')).toBe('read')
    expect(store.listGroups().find((g) => g.id === 'devs')?.managed).toBe(true)
  })

  it('ignores invalid claim group names and keeps the latest sign-in claim', async () => {
    const store = await storeWithUsers()
    await store.recordSignIn({ sub: 'bob', name: 'Bob', groups: ['Domain Users', 'ops', 'ops'] })
    expect(store.groupsOf('bob')).toEqual(['ops'])
  })

  it('admin groups make their members admins, from a claim or a local membership', async () => {
    const store = await storeWithUsers(new Set(['dba']))
    // Carol's claim carries dba.
    expect(store.isAdmin('carol')).toBe(true)
    expect(store.accessFor('carol', 'anything')).toBe('readwrite')
    expect(store.getUser('carol')?.isAdmin).toBe(true)
    // Dave becomes an admin when added locally, and stops when removed.
    expect(store.isAdmin('dave')).toBe(false)
    await store.saveGroup({ id: 'dba', name: 'DBA' })
    await store.setGroupMembers('dba', ['dave'])
    expect(store.isAdmin('dave')).toBe(true)
    await store.setGroupMembers('dba', [])
    expect(store.isAdmin('dave')).toBe(false)
    // Group admins are not configured admins: they can still be edited.
    await expect(store.setAssignment('carol', 'c1', 'read')).resolves.toBeUndefined()
  })

  it('deleting a group drops its assignments and memberships', async () => {
    const store = await storeWithUsers()
    await store.saveGroup({ id: 'ops', name: 'Ops' })
    await store.setGroupMembers('ops', ['dave'])
    await store.setAssignment({ kind: 'group', id: 'ops' }, 'c1', 'readwrite')
    expect(store.accessFor('dave', 'c1')).toBe('readwrite')
    await store.deleteGroup('ops')
    expect(store.accessFor('dave', 'c1')).toBeNull()
    expect(store.listAssignments()).toEqual([])
    expect(store.groupsOf('dave')).toEqual([])
    await expect(store.deleteGroup('ops')).rejects.toThrow('Unknown group')
  })

  it('reports exactly the users whose access changed', async () => {
    const store = await storeWithUsers(new Set(['admins']))
    await store.saveGroup({ id: 'devs', name: 'Developers' })
    await store.saveGroup({ id: 'admins', name: 'Admins' })
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs].sort()))

    await store.setAssignment({ kind: 'group', id: 'devs' }, 'c1', 'read')
    expect(changes.pop()).toEqual(['bob', 'carol'])
    await store.setGroupMembers('devs', ['dave'])
    expect(changes.pop()).toEqual(['dave'])
    // Renaming changes nobody's access: no event.
    await store.saveGroup({ id: 'devs', name: 'Devs' })
    expect(changes).toEqual([])
    // Admin status from a local membership.
    await store.setGroupMembers('admins', ['dave'])
    expect(changes.pop()).toEqual(['dave'])
    // Bob and Carol lose the group's access; Dave (an admin now) loses a membership.
    await store.deleteGroup('devs')
    expect(changes.pop()).toEqual(['bob', 'carol', 'dave'])
    await store.removeUser('dave')
    expect(changes.pop()).toEqual(['dave'])
  })
})
