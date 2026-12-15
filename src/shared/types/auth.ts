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
}

/** A user known to the server: signed in at least once, or added by an admin. */
export interface KnownUser {
  sub: string
  name: string
  email?: string
  isAdmin: boolean
  /** ISO-8601 time of the last sign-in; null if the user never signed in. */
  lastSignInAt: string | null
}

/** One user's access to one connection. Absence means no access. */
export interface Assignment {
  sub: string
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
  sub: string
  connectionId: string
  access: AccessLevel | null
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
