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
  it('gives an inactive (disabled) user no access and no SmartShell', async () => {
    const store = new AccessStore(dir, admins)
    await store.load()
    await store.addUser('bob')
    await store.setAssignment('bob', 'c1', 'readwrite')
    await store.setShellGrant({ kind: 'user', sub: 'bob' }, true)
    const disabled = new Set<string>()
    store.setUserCheck((sub) => !disabled.has(sub))
    expect(store.accessFor('bob', 'c1')).toBe('readwrite')
    expect(store.canUseShell('bob')).toBe(true)
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs]))
    disabled.add('bob')
    store.usersChanged(['bob'])
    expect(store.accessFor('bob', 'c1')).toBeNull()
    expect(store.canUseShell('bob')).toBe(false)
    expect(changes).toEqual([['bob']])
    expect(store.hasUser('bob')).toBe(true)
    expect(store.hasUser('alice')).toBe(true)
    expect(store.hasUser('nobody')).toBe(false)
  })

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
      {
        sub: 'alice',
        name: 'alice',
        isAdmin: true,
        lastSignInAt: null,
        groups: [],
        lastSignInGroups: [],
        smartShell: false,
        canUseShell: true
      },
      {
        sub: 'bob',
        name: 'Bob',
        email: 'bob@example.com',
        isAdmin: false,
        lastSignInAt: now.toISOString(),
        groups: [],
        lastSignInGroups: [],
        smartShell: false,
        canUseShell: false
      },
      {
        sub: 'carol',
        name: 'Carol',
        isAdmin: false,
        lastSignInAt: null,
        groups: [],
        lastSignInGroups: [],
        smartShell: false,
        canUseShell: false
      }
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

  it('migrates a version 1 file (user-only assignments) and writes version 4', async () => {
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

    // The next write stores version 4, which loads back unchanged.
    await store.saveGroup({ id: 'dba', name: 'DBA' })
    const written = JSON.parse(await readFile(join(dir, ACCESS_FILE), 'utf8')) as {
      version: number
      assignments: unknown[]
    }
    expect(written.version).toBe(4)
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

  it('migrates a version 2 file: groups get no provider names, claim groups become raw values', async () => {
    await writeFile(
      join(dir, ACCESS_FILE),
      JSON.stringify({
        version: 2,
        users: [
          {
            sub: 'bob',
            name: 'Bob',
            lastSignInAt: '2026-11-01T00:00:00.000Z',
            lastSeenGroups: ['devs', 'dba']
          }
        ],
        groups: [{ id: 'dba', name: 'DBA', members: [] }],
        assignments: [{ subject: { kind: 'group', id: 'dba' }, connectionId: 'c1', access: 'read' }]
      })
    )
    const store = new AccessStore(dir, admins)
    await store.load()
    expect(store.getGroup('dba')).toMatchObject({ providerNames: [], signInMembers: ['bob'] })
    expect(store.getUser('bob')).toMatchObject({
      lastSignInGroups: ['dba', 'devs'],
      groups: [
        { id: 'dba', sources: ['signIn'] },
        { id: 'devs', sources: ['signIn'] }
      ]
    })
    expect(store.accessFor('bob', 'c1')).toBe('read')

    await store.addUser('carol')
    const written = JSON.parse(await readFile(join(dir, ACCESS_FILE), 'utf8')) as {
      version: number
      users: Record<string, unknown>[]
      groups: Record<string, unknown>[]
    }
    expect(written.version).toBe(4)
    expect(written.groups[0]).toEqual({ id: 'dba', name: 'DBA', providerNames: [], members: [] })
    expect(written.users[0]).toMatchObject({ sub: 'bob', lastSignInGroups: ['dba', 'devs'] })
    expect(written.users[0]).not.toHaveProperty('lastSeenGroups')
  })

  it('drops invalid and duplicate provider names of a stored file', async () => {
    await writeFile(
      join(dir, ACCESS_FILE),
      JSON.stringify({
        version: 3,
        users: [],
        groups: [
          { id: 'a', name: 'A', providerNames: ['G1', ' padded ', '', 7, 'x'.repeat(257)] },
          { id: 'b', name: 'B', providerNames: ['G1', 'G2'] }
        ],
        assignments: []
      })
    )
    const store = new AccessStore(dir, admins)
    await store.load()
    expect(store.getGroup('a')?.providerNames).toEqual(['G1'])
    expect(store.getGroup('b')?.providerNames).toEqual(['G2'])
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
      providerNames: [],
      members: ['carol', 'dave'],
      signInMembers: ['carol'],
      smartShell: false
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
        providerNames: [],
        members: [],
        signInMembers: ['carol'],
        smartShell: false
      },
      {
        id: 'devs',
        name: 'devs',
        managed: false,
        isAdminGroup: false,
        providerNames: [],
        members: [],
        signInMembers: ['bob', 'carol'],
        smartShell: false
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

  it('keeps the raw values of the latest sign-in; only ids or provider names give groups', async () => {
    const store = await storeWithUsers()
    await store.recordSignIn({
      sub: 'bob',
      name: 'Bob',
      groups: [' Domain Users ', 'ops', 'ops', '', 'x'.repeat(257)]
    })
    expect(store.getUser('bob')?.lastSignInGroups).toEqual(['Domain Users', 'ops'])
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

describe('AccessStore provider names', () => {
  const DN = 'CN=DBA,OU=Groups,DC=example,DC=com'
  /** Not a valid group id (a lowercase OTHER would be one, and match by id). */
  const OTHER = 'Domain Users'

  async function storeWith(adminGroups: Set<string> = new Set()): Promise<AccessStore> {
    const store = new AccessStore(dir, admins, adminGroups)
    await store.load()
    await store.recordSignIn({ sub: 'bob', name: 'Bob', groups: ['devs'] })
    await store.recordSignIn({ sub: 'carol', name: 'Carol', groups: [DN, OTHER] })
    return store
  }

  it('resolves claim values through provider names', async () => {
    const store = await storeWith()
    await store.saveGroup({ id: 'dba', name: 'DBA', providerNames: [DN] })
    await store.setAssignment({ kind: 'group', id: 'dba' }, 'c1', 'readwrite')
    expect(store.groupsOf('carol')).toEqual(['dba'])
    expect(store.accessFor('carol', 'c1')).toBe('readwrite')
    expect(store.getGroup('dba')).toMatchObject({ providerNames: [DN], signInMembers: ['carol'] })
    expect(store.getUser('carol')).toMatchObject({
      groups: [{ id: 'dba', sources: ['signIn'] }],
      lastSignInGroups: [DN, OTHER]
    })
  })

  it('keeps matching a claim value equal to a group id', async () => {
    const store = await storeWith()
    await store.saveGroup({ id: 'devs', name: 'Developers', providerNames: ['Developers EU'] })
    await store.setAssignment({ kind: 'group', id: 'devs' }, 'c1', 'read')
    expect(store.accessFor('bob', 'c1')).toBe('read')
    await store.recordSignIn({ sub: 'dave', name: 'Dave', groups: ['Developers EU'] })
    expect(store.accessFor('dave', 'c1')).toBe('read')
    expect(store.getGroup('devs')?.signInMembers).toEqual(['bob', 'dave'])
  })

  it('lists unmatched values as "From sign-in" with their raw value; they give nothing', async () => {
    const store = await storeWith()
    expect(store.listGroups()).toEqual([
      {
        id: DN,
        name: DN,
        managed: false,
        isAdminGroup: false,
        providerNames: [],
        members: [],
        signInMembers: ['carol'],
        smartShell: false
      },
      {
        id: OTHER,
        name: OTHER,
        managed: false,
        isAdminGroup: false,
        providerNames: [],
        members: [],
        signInMembers: ['carol'],
        smartShell: false
      },
      {
        id: 'devs',
        name: 'devs',
        managed: false,
        isAdminGroup: false,
        providerNames: [],
        members: [],
        signInMembers: ['bob'],
        smartShell: false
      }
    ])
    expect(store.groupsOf('carol')).toEqual([])
    // Linking the DN moves it from "From sign-in" to the group.
    await store.saveGroup({ id: 'dba', name: 'DBA' })
    const linked = await store.linkProviderName(DN, 'dba')
    expect(linked).toMatchObject({ id: 'dba', providerNames: [DN], signInMembers: ['carol'] })
    expect(store.listGroups().map((g) => g.id)).toEqual([OTHER, 'dba', 'devs'])
    // Linking again changes nothing.
    await expect(store.linkProviderName(DN, 'dba')).resolves.toMatchObject({ providerNames: [DN] })
    await expect(store.linkProviderName(DN, 'ghosts')).rejects.toThrow('Unknown group')
  })

  it('a provider name belongs to one group, within the limits', async () => {
    const store = await storeWith()
    await store.saveGroup({ id: 'dba', name: 'DBA', providerNames: [DN] })
    await store.saveGroup({ id: 'ops', name: 'Ops' })
    const taken = { code: 'errors:admin.providerNameTaken' }
    await expect(store.linkProviderName(DN, 'ops')).rejects.toMatchObject(taken)
    await expect(
      store.saveGroup({ id: 'ops', name: 'Ops', providerNames: [OTHER, DN] })
    ).rejects.toMatchObject(taken)
    await expect(
      store.saveGroup({ id: 'new', name: 'New', providerNames: [DN] })
    ).rejects.toMatchObject(taken)
    expect(store.getGroup('ops')?.providerNames).toEqual([])
    expect(store.getGroup('new')).toBeUndefined()
    // The same group may keep its own names; saving without providerNames keeps them.
    await store.saveGroup({ id: 'dba', name: 'Database admins' })
    expect(store.getGroup('dba')?.providerNames).toEqual([DN])
    await expect(
      store.saveGroup({
        id: 'ops',
        name: 'Ops',
        providerNames: Array.from({ length: 51 }, (_, i) => `g${i}`)
      })
    ).rejects.toThrow('at most 50')
    await expect(
      store.saveGroup({ id: 'ops', name: 'Ops', providerNames: ['x'.repeat(257)] })
    ).rejects.toThrow()
    // Once removed from a group, a name is free again.
    await store.saveGroup({ id: 'dba', name: 'DBA', providerNames: [] })
    await expect(store.linkProviderName(DN, 'ops')).resolves.toMatchObject({ providerNames: [DN] })
  })

  it('re-evaluates every known user at once when provider names change', async () => {
    const store = await storeWith()
    await store.saveGroup({ id: 'dba', name: 'DBA' })
    await store.setAssignment({ kind: 'group', id: 'dba' }, 'c1', 'read')
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs].sort()))

    await store.linkProviderName(DN, 'dba')
    expect(changes.pop()).toEqual(['carol'])
    expect(store.accessFor('carol', 'c1')).toBe('read')

    // Moving the name to another group without access takes it away.
    await store.saveGroup({ id: 'dba', name: 'DBA', providerNames: [] })
    expect(changes.pop()).toEqual(['carol'])
    expect(store.accessFor('carol', 'c1')).toBeNull()

    // A change of provider names that resolves nobody differently: no event.
    await store.saveGroup({ id: 'dba', name: 'DBA', providerNames: ['nobody-has-this'] })
    expect(changes).toEqual([])
  })

  it('admin groups match through provider names; unmatched values never do', async () => {
    const store = await storeWith(new Set(['admins', 'devs']))
    // Compatibility: a claim value that is a valid id counts even before the group exists.
    expect(store.isAdmin('bob')).toBe(true)
    // A DN that equals no id is not an admin group until it is linked.
    expect(store.isAdmin('carol')).toBe(false)
    expect(store.listGroups().find((g) => g.id === DN)?.isAdminGroup).toBe(false)
    await store.saveGroup({ id: 'admins', name: 'Admins' })
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs]))
    await store.linkProviderName(OTHER, 'admins')
    expect(changes.pop()).toEqual(['carol'])
    expect(store.isAdmin('carol')).toBe(true)
    expect(store.getUser('carol')?.isAdmin).toBe(true)
  })
})

describe('AccessStore SmartShell permission', () => {
  async function storeWithUsers(adminGroups: Set<string> = new Set()): Promise<AccessStore> {
    const store = new AccessStore(dir, admins, adminGroups)
    await store.load()
    await store.recordSignIn({ sub: 'bob', name: 'Bob', groups: ['devs'] })
    await store.recordSignIn({ sub: 'carol', name: 'Carol' })
    await store.recordSignIn({ sub: 'dave', name: 'Dave', groups: ['ops'] })
    return store
  }

  it('nobody has it by default; admins always have it', async () => {
    const store = await storeWithUsers(new Set(['ops']))
    expect(store.canUseShell('alice')).toBe(true)
    // Admin through an admin group.
    expect(store.canUseShell('dave')).toBe(true)
    expect(store.canUseShell('bob')).toBe(false)
    expect(store.canUseShell('carol')).toBe(false)
    expect(store.canUseShell('stranger')).toBe(false)
    expect(store.getUser('alice')).toMatchObject({ smartShell: false, canUseShell: true })
    await expect(store.setShellGrant({ kind: 'user', sub: 'alice' }, true)).rejects.toThrow(
      'Admins can always use SmartShell'
    )
  })

  it('is granted directly, and survives a new sign-in and reloads', async () => {
    const store = await storeWithUsers()
    await store.setShellGrant({ kind: 'user', sub: 'carol' }, true)
    expect(store.canUseShell('carol')).toBe(true)
    expect(store.getUser('carol')).toMatchObject({ smartShell: true, canUseShell: true })
    await store.recordSignIn({ sub: 'carol', name: 'Carol R.' })
    await store.addUser('carol', 'Carol')
    expect(store.canUseShell('carol')).toBe(true)

    const reloaded = new AccessStore(dir, admins)
    await reloaded.load()
    expect(reloaded.canUseShell('carol')).toBe(true)
    expect(reloaded.canUseShell('bob')).toBe(false)

    await reloaded.setShellGrant({ kind: 'user', sub: 'carol' }, false)
    expect(reloaded.canUseShell('carol')).toBe(false)
    const written = JSON.parse(await readFile(join(dir, ACCESS_FILE), 'utf8')) as {
      version: number
      users: Record<string, unknown>[]
    }
    expect(written.version).toBe(4)
    expect(written.users.find((u) => u['sub'] === 'carol')).not.toHaveProperty('smartShell')
    await expect(reloaded.setShellGrant({ kind: 'user', sub: 'nobody' }, true)).rejects.toThrow(
      'Unknown user'
    )
  })

  it('is granted through a group: local members and sign-in members', async () => {
    const store = await storeWithUsers()
    await expect(store.setShellGrant({ kind: 'group', id: 'devs' }, true)).rejects.toThrow(
      'Unknown group'
    )
    await store.saveGroup({ id: 'devs', name: 'Developers' })
    await store.setShellGrant({ kind: 'group', id: 'devs' }, true)
    // Bob through his sign-in claim.
    expect(store.canUseShell('bob')).toBe(true)
    expect(store.getUser('bob')).toMatchObject({ smartShell: false, canUseShell: true })
    expect(store.getGroup('devs')?.smartShell).toBe(true)
    // Carol through a local membership.
    expect(store.canUseShell('carol')).toBe(false)
    await store.setGroupMembers('devs', ['carol'])
    expect(store.canUseShell('carol')).toBe(true)
    // Renaming the group keeps the grant.
    await store.saveGroup({ id: 'devs', name: 'Devs' })
    expect(store.getGroup('devs')?.smartShell).toBe(true)
    // Deleting the group drops it.
    await store.deleteGroup('devs')
    expect(store.canUseShell('bob')).toBe(false)
    expect(store.canUseShell('carol')).toBe(false)
  })

  it('reports the users whose permission changed', async () => {
    const store = await storeWithUsers()
    await store.saveGroup({ id: 'devs', name: 'Developers' })
    const changes: string[][] = []
    store.onChange((subs) => changes.push([...subs].sort()))
    await store.setShellGrant({ kind: 'user', sub: 'carol' }, true)
    expect(changes.pop()).toEqual(['carol'])
    await store.setShellGrant({ kind: 'group', id: 'devs' }, true)
    expect(changes.pop()).toEqual(['bob'])
    // Carol already has it directly: joining the group changes groups, not the permission.
    await store.setShellGrant({ kind: 'user', sub: 'carol' }, true)
    expect(changes).toEqual([])
    await store.setShellGrant({ kind: 'group', id: 'devs' }, false)
    expect(changes.pop()).toEqual(['bob'])
  })

  it('migrates a version 3 file: nobody has the permission', async () => {
    await writeFile(
      join(dir, ACCESS_FILE),
      JSON.stringify({
        version: 3,
        users: [{ sub: 'bob', name: 'Bob', lastSignInAt: null, lastSignInGroups: ['devs'] }],
        groups: [{ id: 'devs', name: 'Devs', providerNames: [], members: ['bob'] }],
        assignments: []
      })
    )
    const store = new AccessStore(dir, admins)
    await store.load()
    expect(store.canUseShell('bob')).toBe(false)
    expect(store.getGroup('devs')?.smartShell).toBe(false)
    // Only the literal `true` grants (a damaged value does not).
    await writeFile(
      join(dir, ACCESS_FILE),
      JSON.stringify({
        version: 4,
        users: [{ sub: 'bob', name: 'Bob', lastSignInAt: null, smartShell: 'yes' }],
        groups: [{ id: 'devs', name: 'Devs', providerNames: [], members: [], smartShell: true }],
        assignments: []
      })
    )
    await store.load()
    expect(store.getUser('bob')?.smartShell).toBe(false)
    expect(store.getGroup('devs')?.smartShell).toBe(true)
  })
})
