import { IPC, type InvokeChannel } from '@shared/ipc-contract'
import { describe, expect, it, vi } from 'vitest'
import type { UsersService } from '../services/users/users-service'
import { IpcRequestError } from './errors'
import type { IpcRegistrar } from './handler'
import {
  registerUsersIpc,
  validateCreateUserRequest,
  validateDropRoleRequest,
  validateDropUserRequest,
  validateListRolesRequest,
  validateSaveRoleRequest,
  validateUpdateUserRequest,
  validateUserRolesRequest,
  validateUsersScope
} from './users'

const user = { connectionId: 'c', database: 'admin', user: 'app' }
const roles = [{ role: 'read', db: 'shop' }]

function rejects(validate: (raw: unknown) => unknown, raw: unknown): void {
  expect(() => validate(raw)).toThrow(IpcRequestError)
}

describe('users request validation', () => {
  it('accepts a scope of one database or of all databases', () => {
    expect(validateUsersScope({ connectionId: 'c', database: null, x: 1 })).toEqual({
      connectionId: 'c',
      database: null
    })
    expect(validateUsersScope({ connectionId: 'c', database: 'shop' })).toEqual({
      connectionId: 'c',
      database: 'shop'
    })
    rejects(validateUsersScope, { connectionId: 'c' })
    rejects(validateUsersScope, { connectionId: 'c', database: '' })
    expect(
      validateListRolesRequest({ connectionId: 'c', database: null, showBuiltin: true })
    ).toEqual({ connectionId: 'c', database: null, showBuiltin: true })
    rejects(validateListRolesRequest, { connectionId: 'c', database: null })
  })

  it('validates create and update requests and drops unknown keys', () => {
    const customData = { level: { $numberInt: '1' } }
    expect(
      validateCreateUserRequest({
        ...user,
        password: 'secret',
        roles,
        mechanisms: ['SCRAM-SHA-256', 'SCRAM-SHA-256'],
        customData,
        digestPassword: false
      })
    ).toEqual({ ...user, password: 'secret', roles, mechanisms: ['SCRAM-SHA-256'], customData })
    expect(validateUpdateUserRequest({ ...user })).toEqual(user)
    expect(validateUpdateUserRequest({ ...user, mechanisms: ['SCRAM-SHA-1'] })).toEqual({
      ...user,
      mechanisms: ['SCRAM-SHA-1']
    })
  })

  it('rejects wrong create and update shapes', () => {
    rejects(validateCreateUserRequest, { ...user, roles })
    rejects(validateCreateUserRequest, { ...user, password: '', roles })
    rejects(validateCreateUserRequest, { ...user, password: 'p', roles: 'read' })
    rejects(validateCreateUserRequest, { ...user, password: 'p', roles: [{ role: 'read' }] })
    rejects(validateCreateUserRequest, { ...user, password: 'p', roles, mechanisms: ['MD5'] })
    rejects(validateCreateUserRequest, { ...user, password: 'p', roles, mechanisms: [] })
    rejects(validateCreateUserRequest, { ...user, password: 'p', roles, customData: [1] })
    rejects(validateUpdateUserRequest, { ...user, password: 42 })
    rejects(validateUpdateUserRequest, { ...user, user: '' })
  })

  it('never puts the password in a validation message', () => {
    const password = 'x'.repeat(5000)
    try {
      validateCreateUserRequest({ ...user, password, roles })
      expect.unreachable()
    } catch (error) {
      expect((error as Error).message).not.toContain(password)
    }
  })

  it('validates role grants, revokes and drops', () => {
    expect(validateUserRolesRequest({ ...user, roles, confirmName: 'app' })).toEqual({
      ...user,
      roles,
      confirmName: 'app'
    })
    expect(validateDropUserRequest({ ...user })).toEqual(user)
    rejects(validateUserRolesRequest, { ...user })
    rejects(validateDropUserRequest, { ...user, confirmName: 1 })
  })

  it('validates privileges and resources of custom roles', () => {
    const role = { connectionId: 'c', database: 'shop', role: 'r' }
    const privileges = [
      { resource: { db: 'shop', collection: '' }, actions: ['find'] },
      { resource: { cluster: true }, actions: ['serverStatus'] },
      { resource: { anyResource: true }, actions: ['anyAction'] }
    ]
    expect(validateSaveRoleRequest({ ...role, privileges, roles })).toEqual({
      ...role,
      privileges,
      roles
    })
    expect(validateDropRoleRequest({ ...role, confirmName: 'r' })).toEqual({
      ...role,
      confirmName: 'r'
    })
    const bad = (resource: unknown, actions: unknown = ['find']): unknown => ({
      ...role,
      privileges: [{ resource, actions }],
      roles: []
    })
    rejects(validateSaveRoleRequest, bad({ cluster: false }))
    rejects(validateSaveRoleRequest, bad({ db: 'shop' }))
    rejects(validateSaveRoleRequest, bad({ db: 'shop', collection: '', cluster: true }))
    rejects(validateSaveRoleRequest, bad({ db: 'shop', collection: '' }, []))
    rejects(validateSaveRoleRequest, bad({ db: 'shop', collection: '' }, [1]))
    rejects(validateSaveRoleRequest, { ...role, privileges: [], roles: [{ db: 'x' }] })
  })
})

describe('registerUsersIpc', () => {
  it('registers every users channel with its service method', async () => {
    const handlers = new Map<string, (request: unknown) => unknown>()
    const registrar: IpcRegistrar = {
      handle(channel, handler, validate) {
        handlers.set(channel, (raw) => handler(validate(raw), { senderFrame: null }))
      }
    }
    const service = {
      listUsers: vi.fn(() => Promise.resolve({ users: [] })),
      dropUser: vi.fn(() => Promise.resolve())
    }
    registerUsersIpc(registrar, service as unknown as UsersService)
    expect([...handlers.keys()].sort()).toEqual(
      (Object.values(IPC.users) as InvokeChannel[]).sort()
    )
    await handlers.get(IPC.users.list)?.({ connectionId: 'c', database: null })
    expect(service.listUsers).toHaveBeenCalledWith({ connectionId: 'c', database: null })
    await handlers.get(IPC.users.drop)?.({ ...user, confirmName: 'app' })
    expect(service.dropUser).toHaveBeenCalledWith({ ...user, confirmName: 'app' })
  })
})
