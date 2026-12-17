import {
  ACCESS_LEVELS,
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  MAX_PROVIDER_NAMES_PER_GROUP,
  MAX_PROVIDER_NAME_LENGTH,
  isGroupId,
  normalizeSignInGroups,
  providerNameIndex,
  resolveSignInGroup,
  maxAccess,
  sameSubject,
  type AccessLevel,
  type AdminGroup,
  type Assignment,
  type AssignmentSubject,
  type GroupSource,
  type KnownUser,
  type SaveGroupRequest,
  type UserGroupRef
} from '@shared/types/auth'
import { ADMIN_ERROR_CODES } from '@shared/types/ipc'
import { IpcRequestError, invalidRequest } from '../../main/ipc/errors'
import { FileDocumentBackend, type DocumentBackend } from '../state/document-backend'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_SUB_LENGTH } from '../config'

export const ACCESS_FILE = 'access.json'
const MAX_CONNECTION_ID_LENGTH = 1024

interface StoredUser {
  sub: string
  name: string
  email?: string
  lastSignInAt: string | null
  /** The raw values of the groups claim of the last sign-in (`normalizeSignInGroups`). */
  lastSignInGroups: string[]
  /** SmartShell granted to this user (features/smartshell.md, rule 6); absent = not. */
  smartShell?: true
}

interface StoredGroup {
  id: string
  name: string
  description?: string
  /** Values of the groups claim that mean this group (unique across groups). */
  providerNames: string[]
  /** Local members (`sub` values), added by an admin. */
  members: string[]
  /** SmartShell granted to the group's members; absent = not. */
  smartShell?: true
}

/**
 * Version 2 added groups and assignment subjects; version 3 added provider names and keeps
 * the raw sign-in claim values; version 4 added the SmartShell grant of users and groups.
 * Older files are migrated on load.
 */
export const ACCESS_FILE_VERSION = 4

interface AccessFile {
  version: typeof ACCESS_FILE_VERSION
  users: StoredUser[]
  groups: StoredGroup[]
  assignments: Assignment[]
}

/** Who signed in: the provider's identity, with the `groups` claim if any. */
export interface SignInIdentity {
  sub: string
  name: string
  email?: string
  groups?: readonly string[]
}

/** Called after a change with the subs whose effective access (or admin status) changed. */
export type AccessListener = (affectedSubs: ReadonlySet<string>) => void

const sortStrings = (values: Iterable<string>): string[] => [...new Set(values)].sort()

/**
 * Known users, groups and assignments to connections, persisted in `<dataDir>/access.json`
 * (features/server-mode.md, "Groups").
 *
 * - A user's groups are the union of their local memberships and the groups their last
 *   sign-in's claim values resolve to (through provider names, or a value equal to a group
 *   id). Resolution happens on every read, so a change of provider names applies at once.
 * - A user's effective access to a connection is the highest of their own assignment and
 *   the assignments of their groups.
 * - Admins are the subs of `MONGROVE_ADMINS` plus the members of `MONGROVE_ADMIN_GROUPS`
 *   (from either source): they have read & write access everywhere. Configured admin subs
 *   cannot be assigned or removed here.
 */
export class AccessStore {
  private readonly store: DocumentBackend
  private users = new Map<string, StoredUser>()
  private groups = new Map<string, StoredGroup>()
  private assignments: Assignment[] = []
  /** Provider name → group id; rebuilt lazily after the groups change. */
  private index: Map<string, string> | null = null
  private readonly listeners = new Set<AccessListener>()
  private queue: Promise<unknown> = Promise.resolve()
  /** Whether a user may use anything at all (e.g. a disabled local account may not). */
  private isUserActive: (sub: string) => boolean = () => true

  constructor(
    dataDir: string,
    private readonly admins: ReadonlySet<string>,
    private readonly adminGroups: ReadonlySet<string> = new Set(),
    /** The shared state database (several replicas); absent = the data folder. */
    documents?: DocumentBackend
  ) {
    this.store = documents ?? new FileDocumentBackend(dataDir)
  }

  async load(): Promise<void> {
    const raw = await this.store.read(ACCESS_FILE, null)
    const parsed = parseFile(raw)
    this.users = new Map(parsed.users.map((user) => [user.sub, user]))
    this.groups = new Map(parsed.groups.map((group) => [group.id, group]))
    this.assignments = parsed.assignments
    this.index = null
  }

  /**
   * Reads the file again (another replica changed it) and tells listeners whose access
   * changed. Queued after pending changes.
   */
  reload(): Promise<void> {
    const result = this.queue.catch(() => undefined).then(() => this.reloadNow())
    this.queue = result
    return result
  }

  private async reloadNow(): Promise<void> {
    const before = this.signatures()
    await this.load()
    const affected = this.diff(before, this.signatures())
    if (affected.size > 0) this.emit(affected)
  }

  private diff(before: Map<string, string>, after: Map<string, string>): Set<string> {
    const nobody = JSON.stringify([false, [], [], false])
    const affected = new Set<string>()
    for (const sub of new Set([...before.keys(), ...after.keys()])) {
      if ((before.get(sub) ?? nobody) !== (after.get(sub) ?? nobody)) affected.add(sub)
    }
    return affected
  }

  /**
   * Sets the check of whether a user may use anything (exists in the sign-in mode, is not
   * disabled): an inactive user has no access to any connection and no SmartShell.
   */
  setUserCheck(isUserActive: (sub: string) => boolean): void {
    this.isUserActive = isUserActive
  }

  /** A known user (signed in once, or added) or a configured admin. */
  hasUser(sub: string): boolean {
    return this.users.has(sub) || this.admins.has(sub)
  }

  /**
   * Tells listeners that these users' effective access may have changed for a reason this
   * store does not see (a local account disabled or enabled).
   */
  usersChanged(subs: Iterable<string>): void {
    const affected = new Set(subs)
    if (affected.size > 0) this.emit(affected)
  }

  /** Listed in `MONGROVE_ADMINS`: not editable from the Administration page. */
  isConfiguredAdmin(sub: string): boolean {
    return this.admins.has(sub)
  }

  /** A configured admin, or a member (local or from sign-in) of an admin group. */
  isAdmin(sub: string): boolean {
    if (this.admins.has(sub)) return true
    if (this.adminGroups.size === 0) return false
    return this.groupsOf(sub).some((id) => this.adminGroups.has(id))
  }

  /** The user's effective groups (local membership + last sign-in claim), sorted. */
  groupsOf(sub: string): string[] {
    return this.groupRefsOf(sub).map((ref) => ref.id)
  }

  /** The user's groups with the source(s) of each membership, sorted by id. */
  groupRefsOf(sub: string): UserGroupRef[] {
    const sources = new Map<string, GroupSource[]>()
    for (const group of this.groups.values()) {
      if (group.members.includes(sub)) sources.set(group.id, ['local'])
    }
    for (const id of this.signInGroupsOf(sub)) {
      sources.set(id, [...(sources.get(id) ?? []), 'signIn'])
    }
    return [...sources.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, from]) => ({ id, sources: from }))
  }

  /**
   * The groups the user's last sign-in resolves to: through provider names, or (for
   * compatibility) values that are valid group ids. Unmatched values count for nothing.
   */
  private signInGroupsOf(sub: string): Set<string> {
    const index = this.providerIndex()
    const ids = new Set<string>()
    for (const value of this.users.get(sub)?.lastSignInGroups ?? []) {
      const id = resolveSignInGroup(value, index)
      if (id !== null) ids.add(id)
    }
    return ids
  }

  private providerIndex(): Map<string, string> {
    this.index ??= providerNameIndex(this.groups.values())
    return this.index
  }

  /**
   * The user's effective access to a connection: read & write for admins, otherwise the
   * highest of the user's own assignment and those of their groups; null = none (always for
   * an inactive user).
   */
  accessFor(sub: string, connectionId: string): AccessLevel | null {
    if (!this.isUserActive(sub)) return null
    if (this.isAdmin(sub)) return 'readwrite'
    const groups = new Set(this.groupsOf(sub))
    let access: AccessLevel | null = null
    for (const a of this.assignments) {
      if (a.connectionId !== connectionId) continue
      const applies = a.subject.kind === 'user' ? a.subject.sub === sub : groups.has(a.subject.id)
      if (applies) access = maxAccess(access, a.access)
    }
    return access
  }

  /**
   * SmartShell permission (features/smartshell.md, rule 6): admins always; otherwise granted
   * to the user or to one of their effective groups (local or from the last sign-in).
   */
  canUseShell(sub: string): boolean {
    if (!this.isUserActive(sub)) return false
    if (this.isAdmin(sub)) return true
    if (this.users.get(sub)?.smartShell === true) return true
    return this.groupsOf(sub).some((id) => this.groups.get(id)?.smartShell === true)
  }

  /** Every known user plus every configured admin (admins first-class, never editable). */
  listUsers(): KnownUser[] {
    const result: KnownUser[] = []
    for (const user of this.users.values()) {
      const known: KnownUser = {
        sub: user.sub,
        name: user.name,
        isAdmin: this.isAdmin(user.sub),
        lastSignInAt: user.lastSignInAt,
        groups: this.groupRefsOf(user.sub),
        lastSignInGroups: [...user.lastSignInGroups],
        smartShell: user.smartShell === true,
        canUseShell: this.canUseShell(user.sub)
      }
      if (user.email !== undefined) known.email = user.email
      result.push(known)
    }
    for (const sub of this.admins) {
      if (!this.users.has(sub)) {
        result.push({
          sub,
          name: sub,
          isAdmin: true,
          lastSignInAt: null,
          groups: this.groupRefsOf(sub),
          lastSignInGroups: [],
          smartShell: false,
          canUseShell: true
        })
      }
    }
    return result.sort((a, b) => a.sub.localeCompare(b.sub))
  }

  getUser(sub: string): KnownUser | undefined {
    return this.listUsers().find((user) => user.sub === sub)
  }

  /**
   * Managed groups, plus the sign-in claim values that match none of them (`managed: false`,
   * id and name are the raw value), sorted by id.
   */
  listGroups(): AdminGroup[] {
    const index = this.providerIndex()
    const signIn = new Map<string, string[]>()
    const unmatched = new Map<string, string[]>()
    for (const user of this.users.values()) {
      for (const value of user.lastSignInGroups) {
        const id = resolveSignInGroup(value, index)
        const target = id !== null && this.groups.has(id) ? signIn : unmatched
        const key = id !== null && this.groups.has(id) ? id : value
        const subs = target.get(key) ?? []
        if (!subs.includes(user.sub)) subs.push(user.sub)
        target.set(key, subs)
      }
    }
    const result: AdminGroup[] = []
    for (const group of this.groups.values()) {
      const view: AdminGroup = {
        id: group.id,
        name: group.name,
        managed: true,
        isAdminGroup: this.adminGroups.has(group.id),
        providerNames: [...group.providerNames],
        members: sortStrings(group.members),
        signInMembers: sortStrings(signIn.get(group.id) ?? []),
        smartShell: group.smartShell === true
      }
      if (group.description !== undefined) view.description = group.description
      result.push(view)
    }
    for (const [value, subs] of unmatched) {
      result.push({
        id: value,
        name: value,
        managed: false,
        // Only a value that is a valid group id can match `MONGROVE_ADMIN_GROUPS`.
        isAdminGroup: isGroupId(value) && this.adminGroups.has(value),
        providerNames: [],
        members: [],
        signInMembers: sortStrings(subs),
        smartShell: false
      })
    }
    return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  getGroup(id: string): AdminGroup | undefined {
    return this.listGroups().find((group) => group.id === id)
  }

  listAssignments(): Assignment[] {
    return this.assignments.map((a) => ({ ...a, subject: { ...a.subject } }))
  }

  /**
   * Records a sign-in: adds the user or refreshes their name, email, last sign-in and the
   * raw values of their groups claim (which replace the previous ones).
   */
  recordSignIn(identity: SignInIdentity, now: Date = new Date()): Promise<void> {
    return this.mutate(() => {
      const stored: StoredUser = {
        sub: identity.sub,
        name: identity.name,
        lastSignInAt: now.toISOString(),
        lastSignInGroups: normalizeSignInGroups(identity.groups)
      }
      if (identity.email !== undefined) stored.email = identity.email
      if (this.users.get(identity.sub)?.smartShell === true) stored.smartShell = true
      this.users.set(identity.sub, stored)
    })
  }

  /** Adds a user before their first sign-in (or updates name/email of a known one). */
  async addUser(sub: string, name?: string, email?: string): Promise<KnownUser> {
    if (this.isConfiguredAdmin(sub)) throw invalidRequest('Admins are defined by configuration')
    await this.mutate(() => {
      const existing = this.users.get(sub)
      const stored: StoredUser = {
        sub,
        name: name ?? existing?.name ?? sub,
        lastSignInAt: existing?.lastSignInAt ?? null,
        lastSignInGroups: existing?.lastSignInGroups ?? []
      }
      const mail = email ?? existing?.email
      if (mail !== undefined) stored.email = mail
      if (existing?.smartShell === true) stored.smartShell = true
      this.users.set(sub, stored)
    })
    const user = this.getUser(sub)
    if (!user) throw new Error('User not stored')
    return user
  }

  /**
   * Removes a user with their assignments, local memberships and recorded sign-in groups
   * (these come back at the next sign-in).
   */
  removeUser(sub: string): Promise<void> {
    if (this.isConfiguredAdmin(sub)) {
      return Promise.reject(invalidRequest('Admins are defined by configuration'))
    }
    return this.mutate(() => {
      if (!this.users.has(sub)) throw invalidRequest('Unknown user')
      this.users.delete(sub)
      this.assignments = this.assignments.filter(
        (a) => !(a.subject.kind === 'user' && a.subject.sub === sub)
      )
      this.groups = new Map(
        [...this.groups].map(([id, group]) => [
          id,
          { ...group, members: group.members.filter((member) => member !== sub) }
        ])
      )
    })
  }

  /**
   * Sets (access) or removes (null) one assignment. A user must be known and not a
   * configured admin; a group must be a managed group. A plain string is a user's `sub`.
   */
  setAssignment(
    subject: AssignmentSubject | string,
    connectionId: string,
    access: AccessLevel | null
  ): Promise<void> {
    const target: AssignmentSubject =
      typeof subject === 'string' ? { kind: 'user', sub: subject } : subject
    if (target.kind === 'user' && this.isConfiguredAdmin(target.sub)) {
      return Promise.reject(invalidRequest('Admins have access to every connection'))
    }
    return this.mutate(() => {
      if (target.kind === 'user' && !this.users.has(target.sub)) {
        throw invalidRequest('Unknown user')
      }
      if (target.kind === 'group' && !this.groups.has(target.id)) {
        throw invalidRequest('Unknown group')
      }
      const next = this.assignments.filter(
        (a) => !(a.connectionId === connectionId && sameSubject(a.subject, target))
      )
      if (access !== null) next.push({ subject: { ...target }, connectionId, access })
      this.assignments = next
    })
  }

  /**
   * Grants (true) or revokes (false) SmartShell to a known user or a managed group
   * (features/smartshell.md, rule 6). Configured admins always have it and cannot be changed.
   */
  setShellGrant(subject: AssignmentSubject, granted: boolean): Promise<void> {
    if (subject.kind === 'user' && this.isConfiguredAdmin(subject.sub)) {
      return Promise.reject(invalidRequest('Admins can always use SmartShell'))
    }
    return this.mutate(() => {
      if (subject.kind === 'user') {
        const user = this.users.get(subject.sub)
        if (!user) throw invalidRequest('Unknown user')
        const next: StoredUser = { ...user }
        if (granted) next.smartShell = true
        else delete next.smartShell
        this.users.set(subject.sub, next)
      } else {
        const group = this.groups.get(subject.id)
        if (!group) throw invalidRequest('Unknown group')
        const next: StoredGroup = { ...group }
        if (granted) next.smartShell = true
        else delete next.smartShell
        this.groups.set(subject.id, next)
      }
    })
  }

  /**
   * Creates a group (unknown id) or renames / describes an existing one, and sets its
   * provider names when given. Every user's last sign-in is resolved again, so a change of
   * provider names applies live.
   */
  async saveGroup(request: SaveGroupRequest): Promise<AdminGroup> {
    await this.mutate(() => {
      const existing = this.groups.get(request.id)
      const providerNames = request.providerNames ?? existing?.providerNames ?? []
      this.checkProviderNames(request.id, providerNames)
      const group: StoredGroup = {
        id: request.id,
        name: request.name,
        providerNames: sortStrings(providerNames),
        members: existing?.members ?? []
      }
      if (request.description !== undefined) group.description = request.description
      if (existing?.smartShell === true) group.smartShell = true
      this.groups.set(request.id, group)
    })
    return this.requireGroup(request.id)
  }

  /**
   * Adds a value of a sign-in claim to a managed group's provider names (no change if the
   * group has it already). Refused if another group has it.
   */
  async linkProviderName(value: string, groupId: string): Promise<AdminGroup> {
    await this.mutate(() => {
      const group = this.groups.get(groupId)
      if (!group) throw invalidRequest('Unknown group')
      if (group.providerNames.includes(value)) return
      const providerNames = [...group.providerNames, value]
      this.checkProviderNames(groupId, providerNames)
      this.groups.set(groupId, { ...group, providerNames: sortStrings(providerNames) })
    })
    return this.requireGroup(groupId)
  }

  /** Provider names must fit the limits and belong to no other group. */
  private checkProviderNames(groupId: string, names: readonly string[]): void {
    if (new Set(names).size > MAX_PROVIDER_NAMES_PER_GROUP) {
      throw invalidRequest(`A group has at most ${MAX_PROVIDER_NAMES_PER_GROUP} provider names`)
    }
    if (names.some((name) => !validProviderName(name))) {
      throw invalidRequest(
        `Provider names are non-empty, trimmed and at most ${MAX_PROVIDER_NAME_LENGTH} characters`
      )
    }
    const owner = this.providerIndex()
    for (const name of names) {
      const id = owner.get(name)
      if (id !== undefined && id !== groupId) {
        throw new IpcRequestError(
          ADMIN_ERROR_CODES.providerNameTaken,
          'The provider name belongs to another group'
        )
      }
    }
  }

  /** Deletes a managed group with its assignments and local memberships. */
  deleteGroup(id: string): Promise<void> {
    return this.mutate(() => {
      if (!this.groups.delete(id)) throw invalidRequest('Unknown group')
      this.assignments = this.assignments.filter(
        (a) => !(a.subject.kind === 'group' && a.subject.id === id)
      )
    })
  }

  /** Replaces the local members of a managed group. Every member must be a known user. */
  async setGroupMembers(id: string, members: readonly string[]): Promise<AdminGroup> {
    await this.mutate(() => {
      const group = this.groups.get(id)
      if (!group) throw invalidRequest('Unknown group')
      const known = new Set([...this.users.keys(), ...this.admins])
      if (members.some((sub) => !known.has(sub))) throw invalidRequest('Unknown user')
      this.groups.set(id, { ...group, members: sortStrings(members) })
    })
    return this.requireGroup(id)
  }

  /** Drops every assignment of a deleted connection. */
  removeConnection(connectionId: string): Promise<void> {
    return this.mutate(() => {
      this.assignments = this.assignments.filter((a) => a.connectionId !== connectionId)
    })
  }

  onChange(listener: AccessListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private requireGroup(id: string): AdminGroup {
    const group = this.getGroup(id)
    if (!group) throw new Error('Group not stored')
    return group
  }

  /** Subs whose access may be anything but "nothing". */
  private relevantSubs(): Set<string> {
    const subs = new Set<string>([...this.users.keys(), ...this.admins])
    for (const group of this.groups.values()) group.members.forEach((sub) => subs.add(sub))
    for (const a of this.assignments) if (a.subject.kind === 'user') subs.add(a.subject.sub)
    return subs
  }

  /**
   * What a user's sessions depend on: admin status, groups, the SmartShell permission and
   * the non-null access to each connection referenced by an assignment (any other connection
   * is "none" for non-admins).
   */
  private signature(sub: string): string {
    const admin = this.isAdmin(sub)
    const levels: [string, AccessLevel][] = []
    if (!admin) {
      for (const id of sortStrings(this.assignments.map((a) => a.connectionId))) {
        const access = this.accessFor(sub, id)
        if (access !== null) levels.push([id, access])
      }
    }
    return JSON.stringify([admin, this.groupsOf(sub), levels, this.canUseShell(sub)])
  }

  private signatures(): Map<string, string> {
    const result = new Map<string, string>()
    for (const sub of this.relevantSubs()) result.set(sub, this.signature(sub))
    return result
  }

  /**
   * Applies a change and persists it; on a write failure the previous state is restored.
   * Listeners are told whose effective access, groups or admin status changed (compared
   * before and after, so every kind of change is covered the same way).
   */
  private mutate(change: () => void): Promise<void> {
    // With shared state: under the cross-replica lock, on the latest version.
    const run = (): Promise<void> =>
      this.store.exclusive(ACCESS_FILE, async () => {
        if (await this.store.isStale(ACCESS_FILE)) await this.reloadNow()
        await apply()
      })
    const apply = async (): Promise<void> => {
      const users = new Map(this.users)
      const groups = new Map(this.groups)
      const assignments = this.assignments
      let affected: Set<string>
      try {
        const before = this.signatures()
        change()
        this.index = null
        affected = this.diff(before, this.signatures())
        const file: AccessFile = {
          version: ACCESS_FILE_VERSION,
          users: [...this.users.values()],
          groups: [...this.groups.values()],
          assignments: this.assignments
        }
        await this.store.write(ACCESS_FILE, file)
      } catch (error) {
        this.users = users
        this.groups = groups
        this.assignments = assignments
        this.index = null
        throw error
      }
      if (affected.size > 0) this.emit(affected)
    }
    const result = this.queue.catch(() => undefined).then(run)
    this.queue = result
    return result
  }

  private emit(affected: Set<string>): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(affected)
      } catch (error) {
        console.error('[access] change listener failed', error)
      }
    }
  }
}

function validString(value: unknown, max: number): value is string {
  return typeof value === 'string' && value !== '' && value.length <= max
}

function validProviderName(value: unknown): value is string {
  return validString(value, MAX_PROVIDER_NAME_LENGTH) && value.trim() === value
}

function parseSubject(o: Record<string, unknown>): AssignmentSubject | null {
  // Version 1: `{ sub, connectionId, access }`.
  if (o['subject'] === undefined) {
    return validString(o['sub'], MAX_SUB_LENGTH) ? { kind: 'user', sub: o['sub'] } : null
  }
  const subject = (o['subject'] ?? {}) as Record<string, unknown>
  if (subject['kind'] === 'user' && validString(subject['sub'], MAX_SUB_LENGTH)) {
    return { kind: 'user', sub: subject['sub'] }
  }
  if (subject['kind'] === 'group' && isGroupId(subject['id'])) {
    return { kind: 'group', id: subject['id'] }
  }
  return null
}

/**
 * Reads `access.json`, dropping invalid entries. Older versions are migrated:
 * - version 1 (users and user-only assignments `{ sub, connectionId, access }`): the
 *   assignments get a user subject and there are no groups yet;
 * - version 2: groups get no provider names, and the claim groups of the last sign-in
 *   (`lastSeenGroups`, valid ids only) become its raw values (`lastSignInGroups`);
 * - versions 1 to 3: nobody has the SmartShell grant (version 4).
 */
export function parseFile(raw: unknown): {
  users: StoredUser[]
  groups: StoredGroup[]
  assignments: Assignment[]
} {
  const users: StoredUser[] = []
  const groups: StoredGroup[] = []
  const assignments: Assignment[] = []
  if (typeof raw !== 'object' || raw === null) return { users, groups, assignments }
  const file = raw as { users?: unknown; groups?: unknown; assignments?: unknown }
  const seen = new Set<string>()
  if (Array.isArray(file.users)) {
    for (const entry of file.users as unknown[]) {
      const o = (entry ?? {}) as Record<string, unknown>
      if (!validString(o['sub'], MAX_SUB_LENGTH) || seen.has(o['sub'])) continue
      const user: StoredUser = {
        sub: o['sub'],
        name: validString(o['name'], MAX_NAME_LENGTH) ? o['name'] : o['sub'],
        lastSignInAt: typeof o['lastSignInAt'] === 'string' ? o['lastSignInAt'] : null,
        lastSignInGroups: normalizeSignInGroups(
          Array.isArray(o['lastSignInGroups'])
            ? (o['lastSignInGroups'] as unknown[])
            : Array.isArray(o['lastSeenGroups'])
              ? (o['lastSeenGroups'] as unknown[])
              : []
        )
      }
      if (validString(o['email'], MAX_EMAIL_LENGTH)) user.email = o['email']
      if (o['smartShell'] === true) user.smartShell = true
      seen.add(user.sub)
      users.push(user)
    }
  }
  const taken = new Set<string>()
  if (Array.isArray(file.groups)) {
    for (const entry of file.groups as unknown[]) {
      const o = (entry ?? {}) as Record<string, unknown>
      const id = o['id']
      if (!isGroupId(id) || groups.some((g) => g.id === id)) continue
      const members = Array.isArray(o['members'])
        ? sortStrings(
            (o['members'] as unknown[]).filter((m): m is string => validString(m, MAX_SUB_LENGTH))
          )
        : []
      // A provider name belongs to one group: the first one keeps it.
      const providerNames = sortStrings(
        (Array.isArray(o['providerNames']) ? (o['providerNames'] as unknown[]) : [])
          .filter(validProviderName)
          .filter((name) => !taken.has(name))
      ).slice(0, MAX_PROVIDER_NAMES_PER_GROUP)
      providerNames.forEach((name) => taken.add(name))
      const group: StoredGroup = {
        id,
        name: validString(o['name'], MAX_GROUP_NAME_LENGTH) ? o['name'] : id,
        providerNames,
        members
      }
      if (validString(o['description'], MAX_GROUP_DESCRIPTION_LENGTH)) {
        group.description = o['description']
      }
      if (o['smartShell'] === true) group.smartShell = true
      groups.push(group)
    }
  }
  if (Array.isArray(file.assignments)) {
    for (const entry of file.assignments as unknown[]) {
      const o = (entry ?? {}) as Record<string, unknown>
      const { connectionId, access } = o
      const subject = parseSubject(o)
      if (subject === null || !validString(connectionId, MAX_CONNECTION_ID_LENGTH)) continue
      if (!(ACCESS_LEVELS as readonly unknown[]).includes(access)) continue
      if (subject.kind === 'group' && !groups.some((g) => g.id === subject.id)) continue
      if (
        assignments.some((a) => a.connectionId === connectionId && sameSubject(a.subject, subject))
      ) {
        continue
      }
      assignments.push({ subject, connectionId, access: access as AccessLevel })
    }
  }
  return { users, groups, assignments }
}
