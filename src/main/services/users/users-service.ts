import { MongoServerError, type Db, type Document } from 'mongodb'
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import { isBuiltinRole } from '@shared/users/catalog'
import {
  USERS_ERROR_CODES,
  type AuthenticationRestriction,
  type CreateUserRequest,
  type DropRoleRequest,
  type DropUserRequest,
  type ListRolesRequest,
  type ListRolesResponse,
  type ListUsersResponse,
  type Privilege,
  type PrivilegeResource,
  type RoleDetails,
  type RoleNameRef,
  type RoleRef,
  type RoleSummary,
  type SaveRoleRequest,
  type UpdateUserRequest,
  type UserDetails,
  type UserRef,
  type UserRolesRequest,
  type UserSummary,
  type UsersScope
} from '@shared/types/users'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { ClientProvider } from '../connections/client-provider'
import { bsonToNumber } from '../query/bson-number'
import { toQueryError } from '../query/mongo-errors'

/** Server error codes mapped to the tab's own messages. */
const UNAUTHORIZED = 13
const USER_NOT_FOUND = 11
const ROLE_NOT_FOUND = 31
const ROLE_EXISTS = 51002
const USER_EXISTS = 51003

/** Databases that cannot hold roles: skipped when listing the roles of all databases. */
const NO_ROLE_DATABASES = new Set(['local', 'config'])

/** Keeps the BSON types of custom data (an Int32 stays an Int32). */
const PRESERVE_TYPES = { promoteValues: false, promoteLongs: false, bsonRegExp: true } as const

export interface UsersServiceOptions {
  /**
   * Whether the connection asks for typed confirmation before destructive operations
   * (`appearance.typedConfirmation`). Defaults to the provider's saved configuration.
   */
  typedConfirmationRequired?: (connectionId: string) => boolean | Promise<boolean>
}

function isDocument(value: unknown): value is Document {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value) as unknown
  return proto === Object.prototype || proto === null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

function roleRefs(value: unknown): RoleRef[] {
  if (!Array.isArray(value)) return []
  return value.filter(isDocument).map((r) => ({ role: text(r.role), db: text(r.db) }))
}

function resourceOf(value: unknown): PrivilegeResource | null {
  if (!isDocument(value)) return null
  if (value.cluster === true) return { cluster: true }
  if (value.anyResource === true) return { anyResource: true }
  if (typeof value.db === 'string' && typeof value.collection === 'string') {
    return { db: value.db, collection: value.collection }
  }
  return null
}

function privileges(value: unknown): Privilege[] {
  if (!Array.isArray(value)) return []
  const result: Privilege[] = []
  for (const entry of value) {
    if (!isDocument(entry)) continue
    const resource = resourceOf(entry.resource)
    if (resource) result.push({ resource, actions: strings(entry.actions) })
  }
  return result
}

function restrictions(value: unknown): AuthenticationRestriction[] {
  if (!Array.isArray(value)) return []
  // usersInfo nests them per role source: flatten one level when needed.
  const flat = (value as unknown[]).flatMap((entry): unknown[] =>
    Array.isArray(entry) ? (entry as unknown[]) : [entry]
  )
  return flat.filter(isDocument).map((entry) => {
    const restriction: AuthenticationRestriction = {}
    if (entry.clientSource !== undefined) restriction.clientSource = strings(entry.clientSource)
    if (entry.serverAddress !== undefined) restriction.serverAddress = strings(entry.serverAddress)
    return restriction
  })
}

function userSummary(doc: Document): UserSummary {
  return {
    user: text(doc.user),
    db: text(doc.db),
    roles: roleRefs(doc.roles),
    mechanisms: strings(doc.mechanisms)
  }
}

function roleSummary(doc: Document): RoleSummary {
  return {
    role: text(doc.role),
    db: text(doc.db),
    isBuiltin: doc.isBuiltin === true,
    roles: roleRefs(doc.roles)
  }
}

function byUser(a: UserSummary, b: UserSummary): number {
  return a.user.localeCompare(b.user) || a.db.localeCompare(b.db)
}

function byRole(a: RoleSummary, b: RoleSummary): number {
  // Custom roles first: they are the ones that can be edited.
  if (a.isBuiltin !== b.isBuiltin) return a.isBuiltin ? 1 : -1
  return a.db.localeCompare(b.db) || a.role.localeCompare(b.role)
}

/** Decodes a canonical EJSON custom data document, keeping every BSON type. */
function decodeCustomData(payload: EjsonPayload): Document {
  let value: unknown
  try {
    value = fromIpc(payload)
  } catch {
    throw invalidRequest('customData is not valid canonical Extended JSON')
  }
  if (!isDocument(value)) throw invalidRequest('customData must be a document')
  return value
}

function serverCode(error: MongoServerError): number | undefined {
  return bsonToNumber(error.code)
}

/**
 * Converts a server error into a safe `IpcRequestError`: missing privileges, unknown or
 * duplicate users and roles get their own codes; the server message is kept as the message.
 * Never includes the command (which may carry a password).
 */
function toUsersError(error: unknown): unknown {
  if (error instanceof MongoServerError) {
    const message = error.errmsg ?? error.message
    const code = serverCode(error)
    if (code === UNAUTHORIZED || error.codeName === 'Unauthorized') {
      return new IpcRequestError(USERS_ERROR_CODES.notAuthorized, message)
    }
    if (code === USER_NOT_FOUND || error.codeName === 'UserNotFound') {
      return new IpcRequestError(USERS_ERROR_CODES.userNotFound, message)
    }
    if (code === ROLE_NOT_FOUND || error.codeName === 'RoleNotFound') {
      return new IpcRequestError(USERS_ERROR_CODES.roleNotFound, message)
    }
    if (code === USER_EXISTS) return new IpcRequestError(USERS_ERROR_CODES.userExists, message)
    if (code === ROLE_EXISTS) return new IpcRequestError(USERS_ERROR_CODES.roleExists, message)
  }
  return toQueryError(error)
}

function rolesDocument(roles: readonly RoleRef[]): Document[] {
  return roles.map((r) => ({ role: r.role, db: r.db }))
}

function privilegesDocument(list: readonly Privilege[]): Document[] {
  return list.map((p) => ({ resource: { ...p.resource }, actions: [...p.actions] }))
}

/**
 * MongoDB users and roles of a connection (features/users-and-roles.md, PROJECT.md §11):
 * `usersInfo`, `rolesInfo`, `createUser`, `updateUser`, `dropUser`, `grantRolesToUser`,
 * `revokeRolesFromUser`, `createRole`, `updateRole`, `dropRole`. Confirmations happen in the
 * UI; this service additionally enforces the typed confirmation of revoke and drop when the
 * connection asks for it. Passwords are passed to the server and forgotten: never stored,
 * logged or returned.
 */
export class UsersService {
  constructor(
    private readonly provider: ClientProvider,
    private readonly options: UsersServiceOptions = {}
  ) {}

  /** The users of one database, or of every database (`forAllDBs`). */
  async listUsers(scope: UsersScope): Promise<ListUsersResponse> {
    const command = scope.database === null ? { usersInfo: { forAllDBs: true } } : { usersInfo: 1 }
    const reply = await this.run(scope.connectionId, scope.database ?? 'admin', command)
    const users = Array.isArray(reply.users) ? reply.users.filter(isDocument) : []
    return { users: users.map(userSummary).sort(byUser) }
  }

  /** One user with its inherited roles and privileges, restrictions and custom data. */
  async getUser(ref: UserRef): Promise<UserDetails> {
    const reply = await this.run(
      ref.connectionId,
      ref.database,
      {
        usersInfo: { user: ref.user, db: ref.database },
        showPrivileges: true,
        showAuthenticationRestrictions: true
      },
      true
    )
    const doc = Array.isArray(reply.users) ? reply.users.find(isDocument) : undefined
    if (!doc) throw new IpcRequestError(USERS_ERROR_CODES.userNotFound, 'No such user')
    const details: UserDetails = {
      ...userSummary(doc),
      authenticationRestrictions: restrictions(doc.authenticationRestrictions),
      inheritedRoles: roleRefs(doc.inheritedRoles),
      inheritedPrivileges: privileges(doc.inheritedPrivileges)
    }
    if (isDocument(doc.customData)) details.customData = toIpc(doc.customData)
    return details
  }

  async createUser(request: CreateUserRequest): Promise<void> {
    const command: Document = {
      createUser: request.user,
      pwd: request.password,
      roles: rolesDocument(request.roles)
    }
    if (request.mechanisms && request.mechanisms.length > 0) {
      command.mechanisms = [...request.mechanisms]
    }
    if (request.customData !== undefined) {
      command.customData = decodeCustomData(request.customData)
    }
    await this.run(request.connectionId, request.database, command)
  }

  /** Changes the password, mechanisms and / or custom data; other fields are left alone. */
  async updateUser(request: UpdateUserRequest): Promise<void> {
    const command: Document = { updateUser: request.user }
    if (request.password !== undefined) command.pwd = request.password
    if (request.mechanisms !== undefined) command.mechanisms = [...request.mechanisms]
    if (request.customData !== undefined) {
      command.customData = decodeCustomData(request.customData)
    }
    if (Object.keys(command).length === 1) return
    await this.run(request.connectionId, request.database, command)
  }

  async grantRoles(request: UserRolesRequest): Promise<void> {
    if (request.roles.length === 0) return
    await this.run(request.connectionId, request.database, {
      grantRolesToUser: request.user,
      roles: rolesDocument(request.roles)
    })
  }

  /** Revokes roles, after the typed confirmation when the connection asks for it. */
  async revokeRoles(request: UserRolesRequest): Promise<void> {
    if (request.roles.length === 0) return
    await this.checkConfirmation(request.connectionId, request.confirmName, request.user)
    await this.run(request.connectionId, request.database, {
      revokeRolesFromUser: request.user,
      roles: rolesDocument(request.roles)
    })
  }

  async dropUser(request: DropUserRequest): Promise<void> {
    await this.checkConfirmation(request.connectionId, request.confirmName, request.user)
    await this.run(request.connectionId, request.database, { dropUser: request.user })
  }

  /**
   * Roles of one database, or of every database the connected user can list (all-databases
   * scope: one `rolesInfo` per database; built-in roles only from admin, where they are
   * complete).
   */
  async listRoles(request: ListRolesRequest): Promise<ListRolesResponse> {
    if (request.database !== null) {
      const reply = await this.run(request.connectionId, request.database, {
        rolesInfo: 1,
        showBuiltinRoles: request.showBuiltin
      })
      return { roles: this.rolesOf(reply).sort(byRole), skippedDatabases: [] }
    }
    const names = await this.databaseNames(request.connectionId)
    const roles: RoleSummary[] = []
    const skippedDatabases: string[] = []
    let lastError: IpcRequestError | null = null
    for (const database of names) {
      try {
        const reply = await this.run(request.connectionId, database, {
          rolesInfo: 1,
          showBuiltinRoles: request.showBuiltin && database === 'admin'
        })
        roles.push(...this.rolesOf(reply))
      } catch (error) {
        if (!(error instanceof IpcRequestError) || error.code !== USERS_ERROR_CODES.notAuthorized) {
          throw error
        }
        lastError = error
        skippedDatabases.push(database)
      }
    }
    if (roles.length === 0 && lastError !== null && skippedDatabases.length === names.length) {
      throw lastError
    }
    return { roles: roles.sort(byRole), skippedDatabases }
  }

  /** One role with its privileges and inherited roles and privileges. */
  async getRole(ref: RoleNameRef): Promise<RoleDetails> {
    const reply = await this.run(ref.connectionId, ref.database, {
      rolesInfo: { role: ref.role, db: ref.database },
      showPrivileges: true,
      showBuiltinRoles: true
    })
    const doc = Array.isArray(reply.roles) ? reply.roles.find(isDocument) : undefined
    if (!doc) throw new IpcRequestError(USERS_ERROR_CODES.roleNotFound, 'No such role')
    return {
      ...roleSummary(doc),
      privileges: privileges(doc.privileges),
      inheritedRoles: roleRefs(doc.inheritedRoles),
      inheritedPrivileges: privileges(doc.inheritedPrivileges),
      authenticationRestrictions: restrictions(doc.authenticationRestrictions)
    }
  }

  async createRole(request: SaveRoleRequest): Promise<void> {
    this.refuseBuiltin(request)
    await this.run(request.connectionId, request.database, {
      createRole: request.role,
      privileges: privilegesDocument(request.privileges),
      roles: rolesDocument(request.roles)
    })
  }

  /** Replaces the privileges and the inherited roles of a custom role. */
  async updateRole(request: SaveRoleRequest): Promise<void> {
    this.refuseBuiltin(request)
    await this.run(request.connectionId, request.database, {
      updateRole: request.role,
      privileges: privilegesDocument(request.privileges),
      roles: rolesDocument(request.roles)
    })
  }

  async dropRole(request: DropRoleRequest): Promise<void> {
    this.refuseBuiltin(request)
    await this.checkConfirmation(request.connectionId, request.confirmName, request.role)
    await this.run(request.connectionId, request.database, { dropRole: request.role })
  }

  private rolesOf(reply: Document): RoleSummary[] {
    return Array.isArray(reply.roles) ? reply.roles.filter(isDocument).map(roleSummary) : []
  }

  /** Database names the connected user can see (admin always included). */
  private async databaseNames(connectionId: string): Promise<string[]> {
    const reply = await this.run(connectionId, 'admin', {
      listDatabases: 1,
      nameOnly: true,
      authorizedDatabases: true
    })
    const names = new Set<string>(['admin'])
    if (Array.isArray(reply.databases)) {
      for (const db of reply.databases) {
        if (isDocument(db) && typeof db.name === 'string' && !NO_ROLE_DATABASES.has(db.name)) {
          names.add(db.name)
        }
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b))
  }

  private refuseBuiltin(ref: RoleNameRef): void {
    if (isBuiltinRole(ref.role, ref.database)) {
      throw new IpcRequestError(USERS_ERROR_CODES.builtinRole, 'Built-in roles cannot be changed')
    }
  }

  private async checkConfirmation(
    connectionId: string,
    typed: string | undefined,
    expected: string
  ): Promise<void> {
    if (!(await this.typedConfirmationRequired(connectionId))) return
    if (typed !== expected) {
      throw new IpcRequestError(
        USERS_ERROR_CODES.confirmationRequired,
        'The name must be typed to confirm'
      )
    }
  }

  private async typedConfirmationRequired(connectionId: string): Promise<boolean> {
    if (this.options.typedConfirmationRequired) {
      return this.options.typedConfirmationRequired(connectionId)
    }
    return this.provider.getConfig(connectionId).appearance.typedConfirmation
  }

  private db(connectionId: string, database: string): Db {
    return this.provider.getClient(connectionId).db(database)
  }

  private async run(
    connectionId: string,
    database: string,
    command: Document,
    preserveTypes = false
  ): Promise<Document> {
    const db = this.db(connectionId, database)
    try {
      return await db.command(command, preserveTypes ? PRESERVE_TYPES : {})
    } catch (error) {
      throw toUsersError(error)
    }
  }
}
