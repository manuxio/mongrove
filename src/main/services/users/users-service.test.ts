import { Int32, MongoClient } from 'mongodb'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { fromIpc, toIpc } from '@shared/bson-serialize'
import { USERS_ERROR_CODES } from '@shared/types/users'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FakeClientProvider, TEST_CONNECTION_ID } from '../query/test-support'
import { UsersService } from './users-service'

const ROOT = { username: 'root', password: 'root-secret-1' }
const DB = 'app'
const connectionId = TEST_CONNECTION_ID

let server: MongoMemoryServer
let client: MongoClient
let provider: FakeClientProvider
let service: UsersService
let counter = 0
let name: string

function connect(username: string, password: string): Promise<MongoClient> {
  return MongoClient.connect(server.getUri(), {
    auth: { username, password },
    authSource: 'admin'
  })
}

function setTypedConfirmation(on: boolean): void {
  provider.config = {
    ...provider.config,
    appearance: { ...provider.config.appearance, typedConfirmation: on }
  }
}

beforeAll(async () => {
  server = await MongoMemoryServer.create({
    auth: { enable: true, customRootName: ROOT.username, customRootPwd: ROOT.password }
  })
  client = await connect(ROOT.username, ROOT.password)
  provider = new FakeClientProvider(client)
  service = new UsersService(provider)
  await client.db(DB).collection('items').insertOne({ a: 1 })
})

afterAll(async () => {
  await client.close()
  await server.stop()
})

beforeEach(() => {
  name = `ur_user${++counter}`
  setTypedConfirmation(false)
})

describe('users', () => {
  it('creates a user, lists it and shows its details with inherited privileges', async () => {
    await service.createUser({
      connectionId,
      database: DB,
      user: name,
      password: 'pw-123456',
      roles: [{ role: 'readWrite', db: DB }],
      mechanisms: ['SCRAM-SHA-256'],
      customData: toIpc({ owner: 'team', level: new Int32(3) })
    })

    const inDb = await service.listUsers({ connectionId, database: DB })
    expect(inDb.users).toContainEqual({
      user: name,
      db: DB,
      roles: [{ role: 'readWrite', db: DB }],
      mechanisms: ['SCRAM-SHA-256']
    })
    const all = await service.listUsers({ connectionId, database: null })
    expect(all.users.map((u) => `${u.user}@${u.db}`)).toEqual(
      expect.arrayContaining([`${name}@${DB}`, 'root@admin'])
    )

    const details = await service.getUser({ connectionId, database: DB, user: name })
    expect(details.inheritedRoles).toContainEqual({ role: 'readWrite', db: DB })
    const actions = details.inheritedPrivileges.flatMap((p) => p.actions)
    expect(actions).toEqual(expect.arrayContaining(['find', 'insert', 'remove', 'update']))
    expect(details.authenticationRestrictions).toEqual([])
    // Custom data keeps its BSON types.
    const custom = fromIpc<{ owner: string; level: unknown }>(details.customData ?? toIpc({}))
    expect(custom.owner).toBe('team')
    expect((custom.level as { _bsontype?: string })._bsontype).toBe('Int32')
    // No password or credentials in the reply.
    expect(JSON.stringify(details)).not.toMatch(/pw-123456|credentials|SCRAM-SHA-256"?:\{/)
  })

  it('authenticates the new user with its password, and with the changed one', async () => {
    await service.createUser({
      connectionId,
      database: 'admin',
      user: name,
      password: 'first-pass',
      roles: [{ role: 'read', db: DB }]
    })
    const first = await connect(name, 'first-pass')
    await first.close()

    await service.updateUser({ connectionId, database: 'admin', user: name, password: 'second' })
    await expect(connect(name, 'first-pass')).rejects.toThrow()
    const second = await connect(name, 'second')
    expect(await second.db(DB).collection('items').countDocuments()).toBe(1)
    await second.close()
  })

  it('updates mechanisms and custom data', async () => {
    await service.createUser({
      connectionId,
      database: DB,
      user: name,
      password: 'pw',
      roles: []
    })
    await service.updateUser({
      connectionId,
      database: DB,
      user: name,
      password: 'pw2',
      mechanisms: ['SCRAM-SHA-1'],
      customData: toIpc({ team: 'ops' })
    })
    const details = await service.getUser({ connectionId, database: DB, user: name })
    expect(details.mechanisms).toEqual(['SCRAM-SHA-1'])
    expect(fromIpc(details.customData ?? toIpc({}))).toEqual({ team: 'ops' })
  })

  it('grants and revokes roles', async () => {
    await service.createUser({ connectionId, database: DB, user: name, password: 'pw', roles: [] })
    await service.grantRoles({
      connectionId,
      database: DB,
      user: name,
      roles: [
        { role: 'read', db: DB },
        { role: 'clusterMonitor', db: 'admin' }
      ]
    })
    let details = await service.getUser({ connectionId, database: DB, user: name })
    expect(details.roles).toEqual(
      expect.arrayContaining([
        { role: 'read', db: DB },
        { role: 'clusterMonitor', db: 'admin' }
      ])
    )
    await service.revokeRoles({
      connectionId,
      database: DB,
      user: name,
      roles: [{ role: 'clusterMonitor', db: 'admin' }]
    })
    details = await service.getUser({ connectionId, database: DB, user: name })
    expect(details.roles).toEqual([{ role: 'read', db: DB }])
  })

  it('drops a user; typed confirmation is enforced when the connection asks for it', async () => {
    await service.createUser({ connectionId, database: DB, user: name, password: 'pw', roles: [] })
    setTypedConfirmation(true)
    await expect(
      service.dropUser({ connectionId, database: DB, user: name })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.confirmationRequired })
    await expect(
      service.revokeRoles({
        connectionId,
        database: DB,
        user: name,
        roles: [{ role: 'read', db: DB }],
        confirmName: 'wrong'
      })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.confirmationRequired })
    await service.dropUser({ connectionId, database: DB, user: name, confirmName: name })
    const { users } = await service.listUsers({ connectionId, database: DB })
    expect(users.some((u) => u.user === name)).toBe(false)
  })

  it('maps duplicate and missing users to their own codes', async () => {
    await service.createUser({ connectionId, database: DB, user: name, password: 'pw', roles: [] })
    await expect(
      service.createUser({ connectionId, database: DB, user: name, password: 'pw', roles: [] })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.userExists })
    await expect(
      service.getUser({ connectionId, database: DB, user: 'ur_missing' })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.userNotFound })
    await expect(
      service.dropUser({ connectionId, database: DB, user: 'ur_missing' })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.userNotFound })
  })
})

describe('roles', () => {
  it('creates, lists, shows, updates and drops a custom role', async () => {
    const role = `ur_role${counter}`
    await service.createRole({
      connectionId,
      database: DB,
      role,
      privileges: [
        { resource: { db: DB, collection: 'items' }, actions: ['find', 'update'] },
        { resource: { db: DB, collection: '' }, actions: ['listCollections'] }
      ],
      roles: [{ role: 'read', db: DB }]
    })

    const custom = await service.listRoles({ connectionId, database: DB, showBuiltin: false })
    expect(custom.roles).toEqual([
      { role, db: DB, isBuiltin: false, roles: [{ role: 'read', db: DB }] }
    ])
    const withBuiltin = await service.listRoles({ connectionId, database: DB, showBuiltin: true })
    expect(withBuiltin.roles[0]?.role).toBe(role)
    expect(withBuiltin.roles.some((r) => r.role === 'readWrite' && r.isBuiltin)).toBe(true)

    const all = await service.listRoles({ connectionId, database: null, showBuiltin: false })
    expect(all.roles.map((r) => `${r.role}@${r.db}`)).toContain(`${role}@${DB}`)
    expect(all.skippedDatabases).toEqual([])

    let details = await service.getRole({ connectionId, database: DB, role })
    expect(details.privileges).toEqual(
      expect.arrayContaining([
        { resource: { db: DB, collection: 'items' }, actions: ['find', 'update'] }
      ])
    )
    expect(details.inheritedRoles).toContainEqual({ role: 'read', db: DB })
    expect(details.inheritedPrivileges.length).toBeGreaterThan(details.privileges.length)

    await service.updateRole({
      connectionId,
      database: DB,
      role,
      privileges: [{ resource: { db: DB, collection: 'items' }, actions: ['insert'] }],
      roles: []
    })
    details = await service.getRole({ connectionId, database: DB, role })
    expect(details.privileges).toEqual([
      { resource: { db: DB, collection: 'items' }, actions: ['insert'] }
    ])
    expect(details.roles).toEqual([])

    setTypedConfirmation(true)
    await expect(service.dropRole({ connectionId, database: DB, role })).rejects.toMatchObject({
      code: USERS_ERROR_CODES.confirmationRequired
    })
    await service.dropRole({ connectionId, database: DB, role, confirmName: role })
    await expect(service.getRole({ connectionId, database: DB, role })).rejects.toMatchObject({
      code: USERS_ERROR_CODES.roleNotFound
    })
  })

  it('creates an admin role with cluster privileges and grants it to a user', async () => {
    const role = `ur_cluster${counter}`
    await service.createRole({
      connectionId,
      database: 'admin',
      role,
      privileges: [{ resource: { cluster: true }, actions: ['serverStatus'] }],
      roles: []
    })
    await service.createUser({
      connectionId,
      database: 'admin',
      user: name,
      password: 'pw',
      roles: [{ role, db: 'admin' }]
    })
    const details = await service.getUser({ connectionId, database: 'admin', user: name })
    expect(details.inheritedPrivileges).toContainEqual({
      resource: { cluster: true },
      actions: ['serverStatus']
    })
    await service.dropUser({ connectionId, database: 'admin', user: name })
    await service.dropRole({ connectionId, database: 'admin', role })
  })

  it('refuses to change built-in roles and maps duplicates', async () => {
    const request = { connectionId, database: DB, role: 'read', privileges: [], roles: [] }
    await expect(service.updateRole(request)).rejects.toMatchObject({
      code: USERS_ERROR_CODES.builtinRole
    })
    await expect(service.dropRole(request)).rejects.toMatchObject({
      code: USERS_ERROR_CODES.builtinRole
    })
    const role = `ur_dup${counter}`
    await service.createRole({ ...request, role })
    await expect(service.createRole({ ...request, role })).rejects.toMatchObject({
      code: USERS_ERROR_CODES.roleExists
    })
    await service.dropRole({ ...request, role })
  })
})

describe('insufficient privileges', () => {
  let limitedClient: MongoClient
  let limited: UsersService

  beforeAll(async () => {
    await client.db('admin').command({
      createUser: 'ur_limited',
      pwd: 'limited-pw',
      roles: [{ role: 'read', db: DB }]
    })
    limitedClient = await connect('ur_limited', 'limited-pw')
    limited = new UsersService(new FakeClientProvider(limitedClient))
  })

  afterAll(async () => {
    await limitedClient.close()
    await client.db('admin').command({ dropUser: 'ur_limited' })
  })

  it('reports notAuthorized with the server message', async () => {
    await expect(limited.listUsers({ connectionId, database: null })).rejects.toMatchObject({
      code: USERS_ERROR_CODES.notAuthorized,
      message: expect.stringMatching(/not authorized/i) as unknown
    })
    await expect(
      limited.createUser({ connectionId, database: DB, user: name, password: 'x', roles: [] })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.notAuthorized })
    await expect(
      limited.listRoles({ connectionId, database: null, showBuiltin: false })
    ).rejects.toMatchObject({ code: USERS_ERROR_CODES.notAuthorized })
  })

  it('still lists its own user (a user may always view itself)', async () => {
    const details = await limited.getUser({ connectionId, database: 'admin', user: 'ur_limited' })
    expect(details.roles).toEqual([{ role: 'read', db: DB }])
  })
})
