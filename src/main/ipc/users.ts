import type { EjsonPayload } from '@shared/bson-serialize'
import { IPC } from '@shared/ipc-contract'
import {
  USER_MECHANISMS,
  USERS_LIMITS,
  type CreateUserRequest,
  type DropRoleRequest,
  type DropUserRequest,
  type ListRolesRequest,
  type Privilege,
  type PrivilegeResource,
  type RoleNameRef,
  type RoleRef,
  type SaveRoleRequest,
  type UpdateUserRequest,
  type UserMechanism,
  type UserRef,
  type UserRolesRequest,
  type UsersScope
} from '@shared/types/users'
import type { UsersService } from '../services/users/users-service'
import { invalidRequest } from './errors'
import { requireName } from './explorer'
import { plainObjectRequest, type InvokeEventLike, type IpcRegistrar } from './handler'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

/** A string of at most `max` characters; empty only when `allowEmpty`. */
function boundedString(value: unknown, field: string, max: number, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && value.length === 0)) {
    throw invalidRequest(`${field} must be a ${allowEmpty ? '' : 'non-empty '}string`)
  }
  return value
}

function boundedArray(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) {
    throw invalidRequest(`${field} must be an array of at most ${max} items`)
  }
  return value
}

function connectionId(request: Record<string, unknown>): string {
  return requireName(request, 'connectionId')
}

function validateScope(request: Record<string, unknown>): UsersScope {
  const { database } = request
  if (database !== null) requireName(request, 'database')
  return { connectionId: connectionId(request), database: database as string | null }
}

export function validateUsersScope(raw: unknown): UsersScope {
  return validateScope(plainObjectRequest(raw))
}

function userRef(request: Record<string, unknown>): UserRef {
  return {
    connectionId: connectionId(request),
    database: requireName(request, 'database'),
    user: boundedString(request.user, 'user', USERS_LIMITS.name)
  }
}

export function validateUserRef(raw: unknown): UserRef {
  return userRef(plainObjectRequest(raw))
}

function roleRefs(value: unknown, field: string): RoleRef[] {
  return boundedArray(value, field, USERS_LIMITS.roles).map((entry, i) => {
    if (!isPlainObject(entry)) throw invalidRequest(`${field}[${i}] must be an object`)
    return {
      role: boundedString(entry.role, `${field}[${i}].role`, USERS_LIMITS.name),
      db: boundedString(entry.db, `${field}[${i}].db`, USERS_LIMITS.name)
    }
  })
}

function mechanisms(value: unknown): UserMechanism[] {
  const list = boundedArray(value, 'mechanisms', USER_MECHANISMS.length)
  if (list.length === 0) throw invalidRequest('mechanisms must not be empty')
  for (const entry of list) {
    if (!(USER_MECHANISMS as readonly unknown[]).includes(entry)) {
      throw invalidRequest(`mechanisms must be among ${USER_MECHANISMS.join(', ')}`)
    }
  }
  return [...new Set(list as UserMechanism[])]
}

/** A password: never echoed in error messages. */
function password(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > USERS_LIMITS.password) {
    throw invalidRequest(`password must be a non-empty string of at most ${USERS_LIMITS.password}`)
  }
  return value
}

function customData(value: unknown): EjsonPayload {
  if (!isPlainObject(value)) throw invalidRequest('customData must be a document')
  return value as EjsonPayload
}

function optionalConfirmName(request: Record<string, unknown>): { confirmName?: string } {
  if (request.confirmName === undefined) return {}
  return {
    confirmName: boundedString(request.confirmName, 'confirmName', USERS_LIMITS.name, true)
  }
}

export function validateCreateUserRequest(raw: unknown): CreateUserRequest {
  const request = plainObjectRequest(raw)
  const result: CreateUserRequest = {
    ...userRef(request),
    password: password(request.password),
    roles: roleRefs(request.roles, 'roles')
  }
  if (request.mechanisms !== undefined) result.mechanisms = mechanisms(request.mechanisms)
  if (request.customData !== undefined) result.customData = customData(request.customData)
  return result
}

export function validateUpdateUserRequest(raw: unknown): UpdateUserRequest {
  const request = plainObjectRequest(raw)
  const result: UpdateUserRequest = userRef(request)
  if (request.password !== undefined) result.password = password(request.password)
  if (request.mechanisms !== undefined) result.mechanisms = mechanisms(request.mechanisms)
  if (request.customData !== undefined) result.customData = customData(request.customData)
  return result
}

export function validateUserRolesRequest(raw: unknown): UserRolesRequest {
  const request = plainObjectRequest(raw)
  return {
    ...userRef(request),
    roles: roleRefs(request.roles, 'roles'),
    ...optionalConfirmName(request)
  }
}

export function validateDropUserRequest(raw: unknown): DropUserRequest {
  const request = plainObjectRequest(raw)
  return { ...userRef(request), ...optionalConfirmName(request) }
}

export function validateListRolesRequest(raw: unknown): ListRolesRequest {
  const request = plainObjectRequest(raw)
  if (typeof request.showBuiltin !== 'boolean') {
    throw invalidRequest('showBuiltin must be a boolean')
  }
  return { ...validateScope(request), showBuiltin: request.showBuiltin }
}

function roleNameRef(request: Record<string, unknown>): RoleNameRef {
  return {
    connectionId: connectionId(request),
    database: requireName(request, 'database'),
    role: boundedString(request.role, 'role', USERS_LIMITS.name)
  }
}

export function validateRoleNameRef(raw: unknown): RoleNameRef {
  return roleNameRef(plainObjectRequest(raw))
}

function resource(value: unknown, field: string): PrivilegeResource {
  if (!isPlainObject(value)) throw invalidRequest(`${field} must be an object`)
  const keys = Object.keys(value).sort().join(',')
  if (keys === 'cluster' && value.cluster === true) return { cluster: true }
  if (keys === 'anyResource' && value.anyResource === true) return { anyResource: true }
  if (keys === 'collection,db') {
    return {
      db: boundedString(value.db, `${field}.db`, USERS_LIMITS.name, true),
      collection: boundedString(value.collection, `${field}.collection`, USERS_LIMITS.name, true)
    }
  }
  throw invalidRequest(
    `${field} must be { db, collection }, { cluster: true } or { anyResource: true }`
  )
}

function privileges(value: unknown): Privilege[] {
  return boundedArray(value, 'privileges', USERS_LIMITS.privileges).map((entry, i) => {
    if (!isPlainObject(entry)) throw invalidRequest(`privileges[${i}] must be an object`)
    const actions = boundedArray(entry.actions, `privileges[${i}].actions`, USERS_LIMITS.actions)
    if (actions.length === 0) throw invalidRequest(`privileges[${i}].actions must not be empty`)
    return {
      resource: resource(entry.resource, `privileges[${i}].resource`),
      actions: actions.map((action, j) =>
        boundedString(action, `privileges[${i}].actions[${j}]`, USERS_LIMITS.name)
      )
    }
  })
}

export function validateSaveRoleRequest(raw: unknown): SaveRoleRequest {
  const request = plainObjectRequest(raw)
  return {
    ...roleNameRef(request),
    privileges: privileges(request.privileges),
    roles: roleRefs(request.roles, 'roles')
  }
}

export function validateDropRoleRequest(raw: unknown): DropRoleRequest {
  const request = plainObjectRequest(raw)
  return { ...roleNameRef(request), ...optionalConfirmName(request) }
}

/**
 * Registers the users channels. `service` is one service (desktop) or a function giving the
 * service of the caller (server mode; access checked by policy before the handler runs).
 */
export function registerUsersIpc(
  registrar: IpcRegistrar,
  service: UsersService | ((event: InvokeEventLike) => UsersService)
): void {
  const of = (event: InvokeEventLike): UsersService =>
    typeof service === 'function' ? service(event) : service
  registrar.handle(IPC.users.list, (r, e) => of(e).listUsers(r), validateUsersScope)
  registrar.handle(IPC.users.get, (r, e) => of(e).getUser(r), validateUserRef)
  registrar.handle(IPC.users.create, (r, e) => of(e).createUser(r), validateCreateUserRequest)
  registrar.handle(IPC.users.update, (r, e) => of(e).updateUser(r), validateUpdateUserRequest)
  registrar.handle(IPC.users.grantRoles, (r, e) => of(e).grantRoles(r), validateUserRolesRequest)
  registrar.handle(IPC.users.revokeRoles, (r, e) => of(e).revokeRoles(r), validateUserRolesRequest)
  registrar.handle(IPC.users.drop, (r, e) => of(e).dropUser(r), validateDropUserRequest)
  registrar.handle(IPC.users.listRoles, (r, e) => of(e).listRoles(r), validateListRolesRequest)
  registrar.handle(IPC.users.getRole, (r, e) => of(e).getRole(r), validateRoleNameRef)
  registrar.handle(IPC.users.createRole, (r, e) => of(e).createRole(r), validateSaveRoleRequest)
  registrar.handle(IPC.users.updateRole, (r, e) => of(e).updateRole(r), validateSaveRoleRequest)
  registrar.handle(IPC.users.dropRole, (r, e) => of(e).dropRole(r), validateDropRoleRequest)
}
