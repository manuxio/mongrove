/**
 * Users, access levels and assignments (server mode, see features/server-mode.md).
 * The desktop app has no users: `AppInfo.user` is null there.
 */

/** Access a user has to a connection. Admins implicitly have 'readwrite' everywhere. */
export type AccessLevel = 'read' | 'readwrite'

export const ACCESS_LEVELS: readonly AccessLevel[] = ['read', 'readwrite']

/** The signed-in user. */
export interface CurrentUser {
  /** OAuth2 / OIDC subject: stable, opaque identifier. */
  sub: string
  name: string
  email?: string
  isAdmin: boolean
  /**
   * Effective groups (local membership plus the groups of the last sign-in), sorted. Server
   * mode; absent in the desktop app.
   */
  groups?: string[]
}

/** Group ids: lowercase letters, digits, `-`, `_` and `.`, 1 to 64 characters. */
export const GROUP_ID_PATTERN = /^[a-z0-9._-]{1,64}$/
export const MAX_GROUP_ID_LENGTH = 64
export const MAX_GROUP_NAME_LENGTH = 128
export const MAX_GROUP_DESCRIPTION_LENGTH = 512

export function isGroupId(value: unknown): value is string {
  return typeof value === 'string' && GROUP_ID_PATTERN.test(value)
}

/**
 * Where a user's membership of a group comes from: added by an admin in Mongrove (`local`)
 * or the `groups` claim of their last sign-in (`signIn`).
 */
export type GroupSource = 'local' | 'signIn'

/** One group of a user, with the sources of the membership (one or both). */
export interface UserGroupRef {
  id: string
  sources: GroupSource[]
}

/** A group created by an admin. The id is stable and matches the provider's group names. */
export interface Group {
  id: string
  name: string
  description?: string
}

/** A group as the Administration page sees it. */
export interface AdminGroup extends Group {
  /**
   * true for groups created by an admin; false for groups only seen in sign-in claims
   * (they still match assignments and admin groups, but cannot be edited until created).
   */
  managed: boolean
  /** Listed in `MONGROVE_ADMIN_GROUPS`: its members are global admins. */
  isAdminGroup: boolean
  /** Members added in Mongrove (`sub` values), sorted. */
  members: string[]
  /** Users whose last sign-in carried this group (`sub` values), sorted; read-only. */
  signInMembers: string[]
}

/** Who an assignment applies to. */
export type AssignmentSubject = { kind: 'user'; sub: string } | { kind: 'group'; id: string }

/** A user known to the server: signed in at least once, or added by an admin. */
export interface KnownUser {
  sub: string
  name: string
  email?: string
  isAdmin: boolean
  /** ISO-8601 time of the last sign-in; null if the user never signed in. */
  lastSignInAt: string | null
  /** Effective groups, each with its sources, sorted by id. */
  groups: UserGroupRef[]
}

/**
 * One user's or one group's access to one connection. Absence means no access. A user's
 * effective access is the highest of their own assignment and those of their groups.
 */
export interface Assignment {
  subject: AssignmentSubject
  connectionId: string
  access: AccessLevel
}

export interface AddUserRequest {
  sub: string
  name?: string
  email?: string
}

export interface RemoveUserRequest {
  sub: string
}

/** Sets (access) or removes (null) one assignment. */
export interface SetAssignmentRequest {
  subject: AssignmentSubject
  connectionId: string
  access: AccessLevel | null
}

/** Creates a group (unknown id) or renames / describes an existing one. */
export interface SaveGroupRequest {
  id: string
  name: string
  description?: string
}

/** Deletes a group with its assignments and local memberships. */
export interface DeleteGroupRequest {
  id: string
}

/** Replaces the local members of a group (known `sub` values). */
export interface SetGroupMembersRequest {
  id: string
  members: string[]
}

/** The highest of two levels (null = no access). */
export function maxAccess(a: AccessLevel | null, b: AccessLevel | null): AccessLevel | null {
  if (a === 'readwrite' || b === 'readwrite') return 'readwrite'
  return a ?? b
}

export function sameSubject(a: AssignmentSubject, b: AssignmentSubject): boolean {
  return a.kind === 'user'
    ? b.kind === 'user' && a.sub === b.sub
    : b.kind === 'group' && a.id === b.id
}

/** Kinds of files an admin can upload in server mode (they replace local paths). */
export type UploadKind = 'pem' | 'sshKey'

export interface UploadFileRequest {
  kind: UploadKind
  /** Original file name, for display only. */
  name: string
  /** File content, base64. At most 1 MiB decoded. */
  contentBase64: string
}

/**
 * Reference to an uploaded file, stored in the connection config where the desktop app
 * stores a local path. Always starts with `upload:`.
 */
export interface UploadFileResponse {
  ref: string
}

export const UPLOAD_REF_PREFIX = 'upload:'
