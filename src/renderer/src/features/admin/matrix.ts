/** Pure logic of the access matrix (Administration › Access) and of the groups. */
import {
  maxAccess,
  sameSubject,
  type AccessLevel,
  type AdminGroup,
  type Assignment,
  type AssignmentSubject,
  type GroupSource,
  type KnownUser,
  type UserGroupRef
} from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'

/** A cell value: no access, or a level. */
export type CellAccess = AccessLevel | 'none'

export const CELL_ACCESS_VALUES: readonly CellAccess[] = ['none', 'read', 'readwrite']

export function userSubject(sub: string): AssignmentSubject {
  return { kind: 'user', sub }
}

export function groupSubject(id: string): AssignmentSubject {
  return { kind: 'group', id }
}

/** A stable string key for a subject (users and groups never collide). */
export function subjectKey(subject: AssignmentSubject): string {
  return subject.kind === 'user' ? `user:${subject.sub}` : `group:${subject.id}`
}

function cellKey(subject: AssignmentSubject, connectionId: string): string {
  return JSON.stringify([subjectKey(subject), connectionId])
}

/** Assignments indexed by subject and connection. */
export type AssignmentIndex = ReadonlyMap<string, AccessLevel>

export function indexAssignments(assignments: readonly Assignment[]): AssignmentIndex {
  const index = new Map<string, AccessLevel>()
  for (const a of assignments) index.set(cellKey(a.subject, a.connectionId), a.access)
  return index
}

/** The direct assignment of one subject (user or group) to a connection. */
export function accessOf(
  index: AssignmentIndex,
  subject: AssignmentSubject,
  connectionId: string
): CellAccess {
  return index.get(cellKey(subject, connectionId)) ?? 'none'
}

/** Access a user gets from their groups: the highest level, and the groups that give it. */
export interface InheritedAccess {
  access: AccessLevel | null
  /** Groups whose assignment is that highest level, sorted. */
  via: string[]
  /** Every group assignment of the user to this connection, by group id. */
  groups: { id: string; access: AccessLevel }[]
}

export function inheritedAccess(
  index: AssignmentIndex,
  groups: readonly UserGroupRef[],
  connectionId: string
): InheritedAccess {
  let access: AccessLevel | null = null
  const found: { id: string; access: AccessLevel }[] = []
  for (const group of [...groups].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const level = index.get(cellKey(groupSubject(group.id), connectionId))
    if (!level) continue
    found.push({ id: group.id, access: level })
    access = maxAccess(access, level)
  }
  return { access, via: found.filter((g) => g.access === access).map((g) => g.id), groups: found }
}

const RANK: Record<CellAccess, number> = { none: 0, read: 1, readwrite: 2 }

/** One user's cell: the direct level (the control) and what the groups add. */
export interface UserCell {
  direct: CellAccess
  effective: CellAccess
  inherited: InheritedAccess
  /** The groups give more than the direct assignment: show "Read (via dba)". */
  raisedByGroups: boolean
}

export function userCell(
  index: AssignmentIndex,
  user: Pick<KnownUser, 'sub' | 'groups'>,
  connectionId: string
): UserCell {
  const direct = accessOf(index, userSubject(user.sub), connectionId)
  const inherited = inheritedAccess(index, user.groups, connectionId)
  const fromGroups: CellAccess = inherited.access ?? 'none'
  const raisedByGroups = RANK[fromGroups] > RANK[direct]
  return { direct, effective: raisedByGroups ? fromGroups : direct, inherited, raisedByGroups }
}

/** The list with one assignment set (a level) or removed (null). Order is kept; new ones last. */
export function withAssignment(
  assignments: readonly Assignment[],
  subject: AssignmentSubject,
  connectionId: string,
  access: AccessLevel | null
): Assignment[] {
  const rest: Assignment[] = []
  let found = false
  for (const a of assignments) {
    if (a.connectionId === connectionId && sameSubject(a.subject, subject)) {
      found = true
      if (access) rest.push({ subject, connectionId, access })
    } else rest.push(a)
  }
  if (!found && access) rest.push({ subject, connectionId, access })
  return rest
}

/** Drops every assignment of a subject (after the user or group is removed). */
export function withoutSubject(
  assignments: readonly Assignment[],
  subject: AssignmentSubject
): Assignment[] {
  return assignments.filter((a) => !sameSubject(a.subject, subject))
}

/**
 * Users with a group's local membership replaced: the members get the `local` source of
 * the group, everyone else loses it (sign-in memberships are kept).
 */
export function withLocalMembers(
  users: readonly KnownUser[],
  groupId: string,
  members: readonly string[]
): KnownUser[] {
  const set = new Set(members)
  return users.map((user) => {
    const others = user.groups.filter((g) => g.id !== groupId)
    const current = user.groups.find((g) => g.id === groupId)
    const sources: GroupSource[] = (current?.sources ?? []).filter((s) => s !== 'local')
    if (set.has(user.sub)) sources.unshift('local')
    const groups =
      sources.length > 0
        ? [...others, { id: groupId, sources }].sort((a, b) => (a.id < b.id ? -1 : 1))
        : others
    return groups.length === user.groups.length && groups.every((g, i) => g === user.groups[i])
      ? user
      : { ...user, groups }
  })
}

export function cellToRequest(value: CellAccess): AccessLevel | null {
  return value === 'none' ? null : value
}

/** Every member of a group (local and from sign-in), without duplicates. */
export function memberCount(group: Pick<AdminGroup, 'members' | 'signInMembers'>): number {
  return new Set([...group.members, ...group.signInMembers]).size
}

function userMatches(user: KnownUser, query: string): boolean {
  return [user.sub, user.name, user.email ?? '', ...user.groups.map((g) => g.id)].some((v) =>
    v.toLowerCase().includes(query)
  )
}

export function groupMatches(group: AdminGroup, query: string): boolean {
  return [group.id, group.name, group.description ?? ''].some((v) =>
    v.toLowerCase().includes(query)
  )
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
  /** User rows of the matrix. */
  rows: KnownUser[]
  /** Group rows of the matrix (managed groups only: only they can be assigned). */
  groupRows: AdminGroup[]
  /** Columns of the matrix. */
  columns: SavedConnection[]
}

/**
 * Applies the search to users, groups and connections. The users table shows the matching
 * users. The matrix shows matching users and groups × matching connections; when the text
 * matches only users or groups, all connections are shown for them, and when it matches
 * only connections, all users and groups are shown for them.
 */
export function filterAccess(
  users: readonly KnownUser[],
  groups: readonly AdminGroup[],
  connections: readonly SavedConnection[],
  search: string
): FilteredAccess {
  const managed = groups.filter((g) => g.managed)
  const query = search.trim().toLowerCase()
  if (!query) {
    return {
      users: [...users],
      rows: [...users],
      groupRows: managed,
      columns: [...connections]
    }
  }
  const matchedUsers = users.filter((u) => userMatches(u, query))
  const matchedGroups = managed.filter((g) => groupMatches(g, query))
  const matchedConnections = connections.filter((c) => connectionMatches(c, query))
  const subjectsMatched = matchedUsers.length > 0 || matchedGroups.length > 0
  if (!subjectsMatched && matchedConnections.length === 0) {
    return { users: [], rows: [], groupRows: [], columns: [] }
  }
  return {
    users: matchedUsers,
    rows: subjectsMatched ? matchedUsers : [...users],
    groupRows: subjectsMatched ? matchedGroups : managed,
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

/** Managed groups first, then by name (then id), locale-aware. */
export function sortGroups(groups: readonly AdminGroup[], locale: string): AdminGroup[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return [...groups].sort(
    (a, b) =>
      Number(b.managed) - Number(a.managed) ||
      collator.compare(a.name || a.id, b.name || b.id) ||
      collator.compare(a.id, b.id)
  )
}
