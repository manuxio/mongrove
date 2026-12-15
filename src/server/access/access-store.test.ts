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
    await store.recordSignIn(
      { sub: 'bob', name: 'Bob', email: 'bob@example.com', isAdmin: false },
      now
    )
    await store.addUser('carol', 'Carol')
    await store.setAssignment('bob', 'c1', 'read')
    await store.setAssignment('carol', 'c1', 'readwrite')

    const reloaded = new AccessStore(dir, admins)
    await reloaded.load()
    expect(reloaded.listUsers()).toEqual([
      { sub: 'alice', name: 'alice', isAdmin: true, lastSignInAt: null },
      {
        sub: 'bob',
        name: 'Bob',
        email: 'bob@example.com',
        isAdmin: false,
        lastSignInAt: now.toISOString()
      },
      { sub: 'carol', name: 'Carol', isAdmin: false, lastSignInAt: null }
    ])
    expect(reloaded.listAssignments()).toEqual([
      { sub: 'bob', connectionId: 'c1', access: 'read' },
      { sub: 'carol', connectionId: 'c1', access: 'readwrite' }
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
    expect(store.listAssignments()).toEqual([{ sub: 'bob', connectionId: 'c2', access: 'read' }])
    expect(JSON.parse(await readFile(join(dir, ACCESS_FILE), 'utf8'))).toBeTruthy()
  })
})
