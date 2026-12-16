/**
 * MongoDB users and roles (features/users-and-roles.md, PROJECT.md §11). Names, databases,
 * role references, privileges and authentication restrictions are plain strings; custom data
 * is a document and travels as canonical EJSON. Passwords cross IPC only in the create and
 * update requests; no response ever carries one.
 */
import type { EjsonPayload } from '../bson-serialize'

/** A role in a database: `role @ db`. */
export interface RoleRef {
  role: string
  db: string
}

/** SCRAM mechanisms a user can have. Not translated (MongoDB names). */
export const USER_MECHANISMS = ['SCRAM-SHA-256', 'SCRAM-SHA-1'] as const
export type UserMechanism = (typeof USER_MECHANISMS)[number]

/**
 * The resource of a privilege, as MongoDB writes it: a database and collection (either may be
 * '' for "any"), the cluster, or any resource.
 */
export type PrivilegeResource =
  { db: string; collection: string } | { cluster: true } | { anyResource: true }

export interface Privilege {
  resource: PrivilegeResource
  actions: string[]
}

/** `{ clientSource, serverAddress }`: CIDR ranges or addresses. */
export interface AuthenticationRestriction {
  clientSource?: string[]
  serverAddress?: string[]
}

/** Database scope of the Users and roles tab: one database, or null for all databases. */
export interface UsersScope {
  connectionId: string
  database: string | null
}

/** One user in the list. */
export interface UserSummary {
  user: string
  /** Authentication database. */
  db: string
  roles: RoleRef[]
  /** May be empty for users of external mechanisms (x.509, LDAP, Kerberos). */
  mechanisms: string[]
}

export interface ListUsersResponse {
  users: UserSummary[]
}

/** A user identified by name and authentication database. */
export interface UserRef {
  connectionId: string
  /** Authentication database. */
  database: string
  user: string
}

/** Everything the user detail shows (`usersInfo` with `showPrivileges`). */
export interface UserDetails extends UserSummary {
  /** Canonical EJSON document, or absent when the user has none. */
  customData?: EjsonPayload
  authenticationRestrictions: AuthenticationRestriction[]
  /** Every role the user has, directly or through other roles. */
  inheritedRoles: RoleRef[]
  /** Every privilege of those roles (empty when the server did not return them). */
  inheritedPrivileges: Privilege[]
}

export interface CreateUserRequest extends UserRef {
  /** Never stored, logged or sent back. */
  password: string
  roles: RoleRef[]
  /** Omitted: the server's default (both SCRAM mechanisms). */
  mechanisms?: UserMechanism[]
  /** Canonical EJSON document. */
  customData?: EjsonPayload
}

/** `updateUser`: only the fields present change. */
export interface UpdateUserRequest extends UserRef {
  /** New password. Never stored, logged or sent back. */
  password?: string
  mechanisms?: UserMechanism[]
  /** New custom data (canonical EJSON); an empty document clears it. */
  customData?: EjsonPayload
}

export interface UserRolesRequest extends UserRef {
  roles: RoleRef[]
  /**
   * Revoke only: the user name as typed by the user. Required (and must equal `user`) when
   * the connection has *Typed confirmation* on.
   */
  confirmName?: string
}

export interface DropUserRequest extends UserRef {
  /** The user name as typed; required on connections with typed confirmation. */
  confirmName?: string
}

export interface ListRolesRequest extends UsersScope {
  /** Also list the built-in roles (read, readWrite, root…). */
  showBuiltin: boolean
}

/** One role in the list. */
export interface RoleSummary {
  role: string
  db: string
  isBuiltin: boolean
  /** Roles this role inherits directly. */
  roles: RoleRef[]
}

export interface ListRolesResponse {
  roles: RoleSummary[]
  /**
   * All-databases scope: databases whose roles could not be listed (missing privileges).
   * Their roles are left out.
   */
  skippedDatabases: string[]
}

export interface RoleNameRef {
  connectionId: string
  database: string
  role: string
}

/** Everything the role detail shows (`rolesInfo` with `showPrivileges`). */
export interface RoleDetails extends RoleSummary {
  privileges: Privilege[]
  /** Every role this role inherits, directly or not. */
  inheritedRoles: RoleRef[]
  /** Its own privileges plus those of the inherited roles. */
  inheritedPrivileges: Privilege[]
  authenticationRestrictions: AuthenticationRestriction[]
}

/** `createRole` / `updateRole` (privileges and inherited roles are replaced as a whole). */
export interface SaveRoleRequest extends RoleNameRef {
  privileges: Privilege[]
  roles: RoleRef[]
}

export interface DropRoleRequest extends RoleNameRef {
  /** The role name as typed; required on connections with typed confirmation. */
  confirmName?: string
}

/** Defensive bounds of requests (far above real values). */
export const USERS_LIMITS = {
  name: 1024,
  password: 1024,
  roles: 1000,
  privileges: 1000,
  actions: 200,
  restrictions: 100
} as const

/** Error codes (keys of the `users` namespace) sent by the users channels. */
export const USERS_ERROR_CODES = {
  /** The connected MongoDB user lacks the privileges (the server message follows). */
  notAuthorized: 'users:errors.notAuthorized',
  userNotFound: 'users:errors.userNotFound',
  userExists: 'users:errors.userExists',
  roleNotFound: 'users:errors.roleNotFound',
  roleExists: 'users:errors.roleExists',
  /** Built-in roles cannot be changed or dropped. */
  builtinRole: 'users:errors.builtinRole',
  /** Typed confirmation missing or wrong. */
  confirmationRequired: 'users:errors.confirmationRequired'
} as const
