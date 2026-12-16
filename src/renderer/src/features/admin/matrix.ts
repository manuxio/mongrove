/** Pure logic of the access matrix (Administration › Access) and of the groups. */
import {
  MAX_GROUP_ID_LENGTH,
  isGroupId,
  maxAccess,
  providerNameIndex,
  resolveSignInGroup,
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
  return [group.id, group.name, group.description ?? '', ...group.providerNames].some((v) =>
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

const byId = (a: { id: string }, b: { id: string }): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/** The subs of the users whose last sign-in carried `value`. */
function receivedBy(users: readonly KnownUser[], value: string): string[] {
  return users.filter((u) => u.lastSignInGroups.includes(value)).map((u) => u.sub)
}

/**
 * Groups and users after values of sign-in claims became provider names of a managed group
 * (linked, or added in the group editor), as the server will resolve them: each value's
 * "From sign-in" entry goes, its users become sign-in members of the group and get the
 * group with the `signIn` source.
 */
export function withLinkedValues(
  groups: readonly AdminGroup[],
  users: readonly KnownUser[],
  groupId: string,
  values: readonly string[]
): { groups: AdminGroup[]; users: KnownUser[] } {
  const target = groups.find((g) => g.id === groupId && g.managed)
  if (!target) return { groups: [...groups], users: [...users] }
  const linked = new Set(values)
  const subs = new Set(target.signInMembers)
  for (const value of linked) receivedBy(users, value).forEach((sub) => subs.add(sub))
  const updated: AdminGroup = {
    ...target,
    providerNames: [...new Set([...target.providerNames, ...linked])].sort(),
    signInMembers: [...subs].sort()
  }
  return {
    groups: groups
      .filter((g) => g.managed || !linked.has(g.id))
      .map((g) => (g === target ? updated : g)),
    users: users.map((user) => {
      if (!subs.has(user.sub) || target.signInMembers.includes(user.sub)) return user
      const current = user.groups.find((g) => g.id === groupId)
      const others = user.groups.filter((g) => g.id !== groupId)
      const sources: GroupSource[] = [...(current?.sources ?? []), 'signIn']
      return { ...user, groups: [...others, { id: groupId, sources }].sort(byId) }
    })
  }
}

/**
 * "From sign-in" entries for the provider names of a deleted group: the values its users
 * received are listed again, as the server does once nothing matches them.
 */
export function unlinkedEntries(
  group: AdminGroup,
  users: readonly KnownUser[],
  groups: readonly AdminGroup[]
): AdminGroup[] {
  const entries: AdminGroup[] = []
  for (const value of group.providerNames) {
    const subs = receivedBy(users, value)
    if (subs.length === 0 || value === group.id) continue
    if (groups.some((g) => g.id === value)) continue
    entries.push({
      id: value,
      name: value,
      managed: false,
      isAdminGroup: false,
      smartShell: false,
      providerNames: [],
      members: [],
      signInMembers: subs.sort()
    })
  }
  return entries
}

/** One received value of a user's last sign-in and what it resolves to. */
export interface SignInValue {
  value: string
  /** The group it resolves to; null when it matches nothing. */
  groupId: string | null
  /** The group exists in Mongrove (false: a valid id nobody created yet). */
  managed: boolean
}

/** A user's last sign-in values, each resolved as the server does, in the received order. */
export function resolveSignInValues(
  values: readonly string[],
  groups: readonly AdminGroup[]
): SignInValue[] {
  const managed = groups.filter((g) => g.managed)
  const index = providerNameIndex(managed)
  const ids = new Set(managed.map((g) => g.id))
  return values.map((value) => {
    const groupId = resolveSignInGroup(value, index)
    return { value, groupId, managed: groupId !== null && ids.has(groupId) }
  })
}

/**
 * The readable part of a sign-in value: the common name of an LDAP DN (`CN=…`), the last
 * segment of a path (`/team/dba`), or the value itself.
 */
export function signInValueLabel(value: string): string {
  const cn = /^\s*CN=([^,]+)/i.exec(value)?.[1]
  const segment = value.includes('/')
    ? value
        .split('/')
        .filter((s) => s.trim() !== '')
        .at(-1)
    : undefined
  return (cn ?? segment ?? value).trim()
}

/**
 * A group id suggested for a sign-in value: its readable part (`signInValueLabel`) made a
 * valid id (lowercase, accents dropped, other characters as `-`), unique among `taken`
 * with a numeric suffix.
 */
export function suggestGroupId(value: string, taken: ReadonlySet<string>): string {
  const base =
    signInValueLabel(value)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, MAX_GROUP_ID_LENGTH) || 'group'
  if (!taken.has(base) && isGroupId(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${n}`
    const candidate = base.slice(0, MAX_GROUP_ID_LENGTH - suffix.length) + suffix
    if (!taken.has(candidate)) return candidate
  }
}
