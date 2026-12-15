/** Pure logic of the access matrix (Administration › Access). */
import type { AccessLevel, Assignment, KnownUser } from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'

/** A cell value: no access, or a level. */
export type CellAccess = AccessLevel | 'none'

export const CELL_ACCESS_VALUES: readonly CellAccess[] = ['none', 'read', 'readwrite']

function cellKey(sub: string, connectionId: string): string {
  return JSON.stringify([sub, connectionId])
}

/** Assignments indexed by user and connection. */
export type AssignmentIndex = ReadonlyMap<string, AccessLevel>

export function indexAssignments(assignments: readonly Assignment[]): AssignmentIndex {
  const index = new Map<string, AccessLevel>()
  for (const a of assignments) index.set(cellKey(a.sub, a.connectionId), a.access)
  return index
}

export function accessOf(index: AssignmentIndex, sub: string, connectionId: string): CellAccess {
  return index.get(cellKey(sub, connectionId)) ?? 'none'
}

/** The list with one assignment set (a level) or removed (null). Order is kept; new ones last. */
export function withAssignment(
  assignments: readonly Assignment[],
  sub: string,
  connectionId: string,
  access: AccessLevel | null
): Assignment[] {
  const rest: Assignment[] = []
  let found = false
  for (const a of assignments) {
    if (a.sub === sub && a.connectionId === connectionId) {
      found = true
      if (access) rest.push({ sub, connectionId, access })
    } else rest.push(a)
  }
  if (!found && access) rest.push({ sub, connectionId, access })
  return rest
}

/** Drops every assignment of a user (after the user is removed). */
export function withoutUser(assignments: readonly Assignment[], sub: string): Assignment[] {
  return assignments.filter((a) => a.sub !== sub)
}

export function cellToRequest(value: CellAccess): AccessLevel | null {
  return value === 'none' ? null : value
}

function userMatches(user: KnownUser, query: string): boolean {
  return [user.sub, user.name, user.email ?? ''].some((v) => v.toLowerCase().includes(query))
}

function connectionMatches(connection: SavedConnection, query: string): boolean {
  const { config } = connection
  return [config.name, config.group ?? '', ...config.hosts.map((h) => h.host)].some((v) =>
    v.toLowerCase().includes(query)
  )
}

export interface FilteredAccess {
  /** Users of the users table. */
  users: KnownUser[]
  /** Rows of the matrix. */
  rows: KnownUser[]
  /** Columns of the matrix. */
  columns: SavedConnection[]
}

/**
 * Applies the search to both users and connections. The users table shows the matching
 * users. The matrix shows matching users × matching connections; when the text matches only
 * users, all connections are shown for them, and when it matches only connections, all
 * users are shown for them.
 */
export function filterAccess(
  users: readonly KnownUser[],
  connections: readonly SavedConnection[],
  search: string
): FilteredAccess {
  const query = search.trim().toLowerCase()
  if (!query) return { users: [...users], rows: [...users], columns: [...connections] }
  const matchedUsers = users.filter((u) => userMatches(u, query))
  const matchedConnections = connections.filter((c) => connectionMatches(c, query))
  if (matchedUsers.length === 0 && matchedConnections.length === 0) {
    return { users: [], rows: [], columns: [] }
  }
  return {
    users: matchedUsers,
    rows: matchedUsers.length > 0 ? matchedUsers : [...users],
    columns: matchedConnections.length > 0 ? matchedConnections : [...connections]
  }
}

/** Admins first, then by name (then sub), locale-aware. */
export function sortUsers(users: readonly KnownUser[], locale: string): KnownUser[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return [...users].sort(
    (a, b) =>
      Number(b.isAdmin) - Number(a.isAdmin) ||
      collator.compare(a.name || a.sub, b.name || b.sub) ||
      collator.compare(a.sub, b.sub)
  )
}
