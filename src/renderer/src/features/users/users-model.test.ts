import { Int32 } from 'bson'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { describe, expect, it } from 'vitest'
import {
  PASSWORD_ALPHABET,
  addRole,
  describeResource,
  diffRoles,
  filterRoles,
  filterUsers,
  formatCustomData,
  fromPrivilegeDraft,
  generatePassword,
  mechanismsSubset,
  parseCustomData,
  passwordStrength,
  removeRole,
  toPrivilegeDraft,
  toggleMechanism,
  validateRoleForm
} from './users-model'

const users = [
  { user: 'app', db: 'admin', roles: [{ role: 'readWrite', db: 'shop' }], mechanisms: [] },
  { user: 'report', db: 'shop', roles: [{ role: 'read', db: 'cache' }], mechanisms: [] }
]

describe('filters', () => {
  it('matches user names and roles, case-insensitively', () => {
    expect(filterUsers(users, '').map((u) => u.user)).toEqual(['app', 'report'])
    expect(filterUsers(users, 'REP').map((u) => u.user)).toEqual(['report'])
    expect(filterUsers(users, 'readwrite').map((u) => u.user)).toEqual(['app'])
    expect(filterUsers(users, '@ cache').map((u) => u.user)).toEqual(['report'])
    expect(filterUsers(users, 'read').map((u) => u.user)).toEqual(['app', 'report'])
  })

  it('matches roles by name, database and inherited roles', () => {
    const roles = [
      { role: 'reporter', db: 'shop', isBuiltin: false, roles: [{ role: 'read', db: 'shop' }] },
      { role: 'root', db: 'admin', isBuiltin: true, roles: [] }
    ]
    expect(filterRoles(roles, 'admin').map((r) => r.role)).toEqual(['root'])
    expect(filterRoles(roles, 'read @').map((r) => r.role)).toEqual(['reporter'])
  })
})

describe('role lists', () => {
  const read = { role: 'read', db: 'shop' }
  const write = { role: 'readWrite', db: 'shop' }

  it('adds without duplicates and removes', () => {
    expect(addRole([read], { ...read })).toEqual([read])
    expect(addRole([read], write)).toEqual([read, write])
    expect(removeRole([read, write], { ...read })).toEqual([write])
  })

  it('diffs grants and revokes', () => {
    const other = { role: 'read', db: 'other' }
    expect(diffRoles([read, write], [write, other])).toEqual({ grant: [other], revoke: [read] })
  })

  it('checks mechanisms', () => {
    expect(mechanismsSubset(['SCRAM-SHA-1', 'SCRAM-SHA-256'], ['SCRAM-SHA-256'])).toBe(true)
    expect(mechanismsSubset(['SCRAM-SHA-1'], ['SCRAM-SHA-256'])).toBe(false)
    expect(toggleMechanism(['SCRAM-SHA-1'], 'SCRAM-SHA-256', true)).toEqual([
      'SCRAM-SHA-1',
      'SCRAM-SHA-256'
    ])
    expect(toggleMechanism(['SCRAM-SHA-1'], 'SCRAM-SHA-1', false)).toEqual([])
  })
})

describe('passwords', () => {
  it('generates passwords of the alphabet without bias for rejected values', () => {
    let next = 0
    const values = [0xffff_ffff, 0, 1, 2]
    const password = generatePassword((buffer) => {
      for (let i = 0; i < buffer.length; i++) buffer[i] = values[next++ % values.length] ?? 0
    }, 6)
    expect(password).toHaveLength(6)
    // 0xffffffff is above the unbiased limit: skipped.
    expect(password.startsWith(`${PASSWORD_ALPHABET[0]}${PASSWORD_ALPHABET[1]}`)).toBe(true)
    for (const char of password) expect(PASSWORD_ALPHABET).toContain(char)
  })

  it('generates strong passwords with crypto', () => {
    const password = generatePassword((buffer) => crypto.getRandomValues(buffer))
    expect(password).toHaveLength(24)
    expect(passwordStrength(password)).toBe('strong')
  })

  it('rates strength', () => {
    expect(passwordStrength('')).toBe('empty')
    expect(passwordStrength('abc')).toBe('weak')
    expect(passwordStrength('abcdefghij')).toBe('weak')
    expect(passwordStrength('abcdefghi1')).toBe('fair')
    expect(passwordStrength('Abcdefg1!x')).toBe('fair')
    expect(passwordStrength('Abcdefgh1!xy')).toBe('strong')
    expect(passwordStrength('abcdefghijklmno1')).toBe('strong')
  })
})

describe('custom data', () => {
  it('parses shell syntax into canonical EJSON, keeping types', () => {
    const result = parseCustomData('{ owner: "api", n: NumberInt(3) }')
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const value = fromIpc<{ owner: string; n: unknown }>(result.value ?? toIpc({}))
    expect(value.owner).toBe('api')
    expect((value.n as { _bsontype?: string })._bsontype).toBe('Int32')
  })

  it('treats empty text as none, or as an empty document to clear it', () => {
    expect(parseCustomData('  ')).toEqual({ ok: true, value: undefined })
    expect(parseCustomData('', true)).toEqual({ ok: true, value: {} })
  })

  it('reports parse errors and never evaluates code', () => {
    const result = parseCustomData('{ a: process.exit(1) }')
    expect(result.ok).toBe(false)
    expect(parseCustomData('{ a: ').ok).toBe(false)
  })

  it('formats custom data back into shell syntax', () => {
    expect(formatCustomData(undefined)).toBe('')
    expect(formatCustomData(toIpc({}))).toBe('')
    expect(formatCustomData(toIpc({ n: new Int32(1) }))).toContain('n: 1')
  })
})

describe('privileges', () => {
  it('converts between privileges and editor rows', () => {
    const privilege = { resource: { db: 'shop', collection: '' }, actions: ['find'] }
    const draft = toPrivilegeDraft(privilege, 'p1')
    expect(draft).toEqual({
      id: 'p1',
      kind: 'database',
      db: 'shop',
      collection: '',
      actions: ['find']
    })
    expect(fromPrivilegeDraft(draft)).toEqual(privilege)
    expect(fromPrivilegeDraft({ ...draft, kind: 'cluster' })).toEqual({
      resource: { cluster: true },
      actions: ['find']
    })
    expect(toPrivilegeDraft({ resource: { anyResource: true }, actions: [] }, 'x').kind).toBe(
      'anyResource'
    )
  })

  it('validates the role form', () => {
    expect(validateRoleForm('', [])).toEqual({ name: 'roleForm.nameRequired' })
    expect(
      validateRoleForm('r', [
        { id: 'a', kind: 'cluster', db: '', collection: '', actions: ['top'] },
        { id: 'b', kind: 'cluster', db: '', collection: '', actions: [] }
      ])
    ).toEqual({ privilegeWithoutActions: 1 })
  })

  it('describes resources', () => {
    expect(describeResource({ cluster: true }).key).toBe('resource.cluster')
    expect(describeResource({ db: '', collection: '' }).key).toBe('resource.everything')
    expect(describeResource({ db: 'shop', collection: '' })).toEqual({
      key: 'resource.database',
      values: { db: 'shop' }
    })
    expect(describeResource({ db: 'shop', collection: 'orders' }).values).toEqual({
      namespace: 'shop.orders'
    })
    expect(describeResource({ db: '', collection: 'orders' }).key).toBe('resource.collectionAnyDb')
  })
})
