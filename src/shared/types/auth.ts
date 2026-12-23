/**
 * Users, access levels and assignments (server mode, see features/server-mode.md).
 * The desktop app has no users: `AppInfo.user` is null there.
 */

/** Access a user has to a connection. Admins implicitly have 'readwrite' everywhere. */
export type AccessLevel = 'read' | 'readwrite'

export const ACCESS_LEVELS: readonly AccessLevel[] = ['read', 'readwrite']

/**
 * How server mode signs users in (`MONGROVE_AUTH`): simulated (`mock`), an OpenID Connect
 * provider (`oidc`) or local accounts with password and TOTP (`local`, features/local-auth.md).
 */
export type ServerAuthMode = 'mock' | 'oidc' | 'local'

/**
 * Usernames of local accounts (features/local-auth.md): 1 to 64 lowercase letters, digits,
 * `.`, `_` and `-`. They are the `sub` of the user.
 */
export const LOCAL_USERNAME_PATTERN = /^[a-z0-9._-]{1,64}$/

export function isLocalUsername(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_USERNAME_PATTERN.test(value)
}

/** The state of a user's local account, for the Administration page (local mode only). */
export interface LocalAccountState {
  /** The administrator configured with `MONGROVE_LOCAL_ADMIN`: not editable here. */
  configured: boolean
  /** A password is set (temporary or chosen). */
  hasPassword: boolean
  /** Signs in with a temporary password and must choose a new one. */
  mustChangePassword: boolean
  /** An authenticator (TOTP) is set up. */
  hasAuthenticator: boolean
  disabled: boolean
  /** Locked for now after too many failed attempts. */
  locked: boolean
}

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
  /**
   * May use SmartShell (features/smartshell.md, rule 6): admins, users granted it directly or
   * through a group. Server mode; absent in the desktop app (where SmartShell is always on).
   */
  canUseShell?: boolean
}

/** Group ids: lowercase letters, digits, `-`, `_` and `.`, 1 to 64 characters. */
export const GROUP_ID_PATTERN = /^[a-z0-9._-]{1,64}$/
export const MAX_GROUP_ID_LENGTH = 64
export const MAX_GROUP_NAME_LENGTH = 128
export const MAX_GROUP_DESCRIPTION_LENGTH = 512

export function isGroupId(value: unknown): value is string {
  return typeof value === 'string' && GROUP_ID_PATTERN.test(value)
}

/** Longest provider name, and longest value kept from a sign-in's groups claim. */
export const MAX_PROVIDER_NAME_LENGTH = 256
/** Most provider names of one group. */
export const MAX_PROVIDER_NAMES_PER_GROUP = 50
/** Most values kept from one sign-in's groups claim. */
export const MAX_SIGN_IN_GROUP_VALUES = 500

/**
 * The values of a sign-in's groups claim as they are kept: trimmed strings, without empty
 * values, values over `MAX_PROVIDER_NAME_LENGTH` characters or duplicates, at most
 * `MAX_SIGN_IN_GROUP_VALUES`, sorted. Anything that is not a string is dropped.
 */
export function normalizeSignInGroups(values: readonly unknown[] | undefined): string[] {
  const kept = new Set<string>()
  for (const value of values ?? []) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed === '' || trimmed.length > MAX_PROVIDER_NAME_LENGTH) continue
    kept.add(trimmed)
    if (kept.size >= MAX_SIGN_IN_GROUP_VALUES) break
  }
  return [...kept].sort()
}

/** What a sign-in value is matched against: a group's id and its provider names. */
export interface ResolvableGroup {
  id: string
  providerNames: readonly string[]
}

/** Provider name → group id (a provider name belongs to one group; the first one wins). */
export function providerNameIndex(groups: Iterable<ResolvableGroup>): Map<string, string> {
  const index = new Map<string, string>()
  for (const group of groups) {
    for (const name of group.providerNames) if (!index.has(name)) index.set(name, group.id)
  }
  return index
}

/**
 * The Mongrove group id a value of the groups claim resolves to, or null when it counts for
 * nothing (features/server-mode.md, "Groups from an OpenID Connect provider"):
 * 1. the group that lists the value among its provider names (exact match);
 * 2. otherwise, for compatibility, the value itself when it is a valid group id: the group
 *    with that id, or a group nobody created yet (it still counts for
 *    `MONGROVE_ADMIN_GROUPS`).
 */
export function resolveSignInGroup(
  value: string,
  index: ReadonlyMap<string, string>
): string | null {
  return index.get(value) ?? (isGroupId(value) ? value : null)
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

/**
 * A group created by an admin. The id is stable; the provider's group names (the values of
 * the groups claim) map to it through its provider names, or by being equal to the id.
 */
export interface Group {
  id: string
  name: string
  description?: string
  /**
   * Exact values of the sign-in groups claim that mean this group (at most
   * `MAX_PROVIDER_NAMES_PER_GROUP`, each at most `MAX_PROVIDER_NAME_LENGTH` characters). A
   * provider name belongs to one group only.
   */
  providerNames: string[]
}

/** A connection whose stored secrets cannot be decrypted: the encryption key changed. */
export interface UnreadableSecrets {
  connectionId: string
  name: string
}

/** A group as the Administration page sees it. */
export interface AdminGroup extends Group {
  /**
   * true for groups created by an admin; false for values of sign-in claims that match no
   * group ("From sign-in": the id and name are the raw value, `providerNames` is empty).
   * Such a value counts for `MONGROVE_ADMIN_GROUPS` only when it is a valid group id; an
   * admin links it to a group or creates a group from it.
   */
  managed: boolean
  /** Listed in `MONGROVE_ADMIN_GROUPS`: its members are global admins. */
  isAdminGroup: boolean
  /** Members added in Mongrove (`sub` values), sorted. */
  members: string[]
  /** Users whose last sign-in carried this group (`sub` values), sorted; read-only. */
  signInMembers: string[]
  /** SmartShell granted to the group's members (managed groups only). */
  smartShell: boolean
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
  /**
   * The raw values of the groups claim of the last sign-in (bounded, sorted), before they
   * are resolved to groups; empty if the user never signed in or the claim was empty.
   */
  lastSignInGroups: string[]
  /** SmartShell granted to the user directly (features/smartshell.md, rule 6). */
  smartShell: boolean
  /** Effective SmartShell permission: admin, direct grant or a granted group. */
  canUseShell: boolean
  /** The local account (`MONGROVE_AUTH=local` only); absent for users without one. */
  local?: LocalAccountState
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

/** Creates a local account with a temporary password (local mode only). */
export interface CreateLocalUserRequest {
  /** The username (`LOCAL_USERNAME_PATTERN`), also the `sub`. */
  sub: string
  name?: string
  email?: string
}

export interface CreateLocalUserResponse {
  user: KnownUser
  /** Shown once to the admin; stored only as a hash. */
  temporaryPassword: string
}

/** Reset password / reset authenticator of a local account. */
export interface LocalUserRequest {
  sub: string
}

export interface ResetLocalPasswordResponse {
  /** Shown once to the admin; stored only as a hash. */
  temporaryPassword: string
}

export interface SetLocalUserDisabledRequest {
  sub: string
  disabled: boolean
}

/** Sets (access) or removes (null) one assignment. */
export interface SetAssignmentRequest {
  subject: AssignmentSubject
  connectionId: string
  access: AccessLevel | null
}

/** Grants (true) or revokes (false) SmartShell to a user or a group. */
export interface SetShellGrantRequest {
  subject: AssignmentSubject
  granted: boolean
}

/** Creates a group (unknown id) or renames / describes an existing one. */
export interface SaveGroupRequest {
  id: string
  name: string
  description?: string
  /**
   * Replaces the group's provider names. Omitted: an existing group keeps its own, a new
   * group has none.
   */
  providerNames?: string[]
}

/** Adds a value of a sign-in claim to a group's provider names. */
export interface LinkProviderNameRequest {
  value: string
  groupId: string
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
