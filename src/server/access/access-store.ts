import {
  ACCESS_LEVELS,
  type AccessLevel,
  type Assignment,
  type CurrentUser,
  type KnownUser
} from '@shared/types/auth'
import { invalidRequest } from '../../main/ipc/errors'
import { JsonStore } from '../../main/storage/json-store'
import { MAX_EMAIL_LENGTH, MAX_NAME_LENGTH, MAX_SUB_LENGTH } from '../config'

export const ACCESS_FILE = 'access.json'

interface StoredUser {
  sub: string
  name: string
  email?: string
  lastSignInAt: string | null
}

interface AccessFile {
  version: 1
  users: StoredUser[]
  assignments: Assignment[]
}

/** Called after a change with the subs whose access changed. */
export type AccessListener = (affectedSubs: ReadonlySet<string>) => void

/**
 * Known users and their assignments to connections, persisted in `<dataDir>/access.json`.
 * Admins come from the configuration (`MONGROVE_ADMINS`): they are listed with `isAdmin`,
 * have read & write access everywhere and cannot be assigned or removed here.
 */
export class AccessStore {
  private readonly store: JsonStore
  private users = new Map<string, StoredUser>()
  private assignments: Assignment[] = []
  private readonly listeners = new Set<AccessListener>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    dataDir: string,
    private readonly admins: ReadonlySet<string>
  ) {
    this.store = new JsonStore(dataDir)
  }

  async load(): Promise<void> {
    const raw = await this.store.read(ACCESS_FILE, null)
    const parsed = parseFile(raw)
    this.users = new Map(parsed.users.map((user) => [user.sub, user]))
    this.assignments = parsed.assignments
  }

  isAdmin(sub: string): boolean {
    return this.admins.has(sub)
  }

  /** The user's access to a connection: admins have read & write everywhere; null = none. */
  accessFor(sub: string, connectionId: string): AccessLevel | null {
    if (this.isAdmin(sub)) return 'readwrite'
    return (
      this.assignments.find((a) => a.sub === sub && a.connectionId === connectionId)?.access ?? null
    )
  }

  /** Every known user plus every configured admin (admins first-class, never editable). */
  listUsers(): KnownUser[] {
    const result: KnownUser[] = []
    for (const user of this.users.values()) {
      const known: KnownUser = {
        sub: user.sub,
        name: user.name,
        isAdmin: this.isAdmin(user.sub),
        lastSignInAt: user.lastSignInAt
      }
      if (user.email !== undefined) known.email = user.email
      result.push(known)
    }
    for (const sub of this.admins) {
      if (!this.users.has(sub)) result.push({ sub, name: sub, isAdmin: true, lastSignInAt: null })
    }
    return result.sort((a, b) => a.sub.localeCompare(b.sub))
  }

  getUser(sub: string): KnownUser | undefined {
    return this.listUsers().find((user) => user.sub === sub)
  }

  listAssignments(): Assignment[] {
    return this.assignments.map((a) => ({ ...a }))
  }

  /** Records a sign-in: adds the user or refreshes their name, email and last sign-in. */
  recordSignIn(user: CurrentUser, now: Date = new Date()): Promise<void> {
    return this.mutate(() => {
      const stored: StoredUser = { sub: user.sub, name: user.name, lastSignInAt: now.toISOString() }
      if (user.email !== undefined) stored.email = user.email
      this.users.set(user.sub, stored)
      return new Set<string>()
    }).then(() => undefined)
  }

  /** Adds a user before their first sign-in (or updates name/email of a known one). */
  async addUser(sub: string, name?: string, email?: string): Promise<KnownUser> {
    if (this.isAdmin(sub)) throw invalidRequest('Admins are defined by configuration')
    await this.mutate(() => {
      const existing = this.users.get(sub)
      const stored: StoredUser = {
        sub,
        name: name ?? existing?.name ?? sub,
        lastSignInAt: existing?.lastSignInAt ?? null
      }
      const mail = email ?? existing?.email
      if (mail !== undefined) stored.email = mail
      this.users.set(sub, stored)
      return new Set<string>()
    })
    const user = this.getUser(sub)
    if (!user) throw new Error('User not stored')
    return user
  }

  /** Removes a user and all their assignments. */
  removeUser(sub: string): Promise<void> {
    if (this.isAdmin(sub)) {
      return Promise.reject(invalidRequest('Admins are defined by configuration'))
    }
    return this.mutate(() => {
      if (!this.users.has(sub)) throw invalidRequest('Unknown user')
      this.users.delete(sub)
      const before = this.assignments.length
      this.assignments = this.assignments.filter((a) => a.sub !== sub)
      return new Set(before === this.assignments.length ? [] : [sub])
    }).then(() => undefined)
  }

  /** Sets (access) or removes (null) one assignment. The user must be known, not an admin. */
  setAssignment(sub: string, connectionId: string, access: AccessLevel | null): Promise<void> {
    if (this.isAdmin(sub)) {
      return Promise.reject(invalidRequest('Admins have access to every connection'))
    }
    return this.mutate(() => {
      if (!this.users.has(sub)) throw invalidRequest('Unknown user')
      const index = this.assignments.findIndex(
        (a) => a.sub === sub && a.connectionId === connectionId
      )
      const previous = index === -1 ? null : (this.assignments[index]?.access ?? null)
      if (previous === access) return new Set<string>()
      const next = this.assignments.filter((_, i) => i !== index)
      if (access !== null) next.push({ sub, connectionId, access })
      this.assignments = next
      return new Set([sub])
    }).then(() => undefined)
  }

  /** Drops every assignment of a deleted connection. */
  removeConnection(connectionId: string): Promise<void> {
    return this.mutate(() => {
      const affected = new Set(
        this.assignments.filter((a) => a.connectionId === connectionId).map((a) => a.sub)
      )
      this.assignments = this.assignments.filter((a) => a.connectionId !== connectionId)
      return affected
    }).then(() => undefined)
  }

  onChange(listener: AccessListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Applies a change and persists it; on a write failure the previous state is restored.
   * Listeners are told which users' access changed.
   */
  private mutate(change: () => Set<string>): Promise<Set<string>> {
    const run = async (): Promise<Set<string>> => {
      const users = new Map(this.users)
      const assignments = this.assignments
      let affected: Set<string>
      try {
        affected = change()
        const file: AccessFile = {
          version: 1,
          users: [...this.users.values()],
          assignments: this.assignments
        }
        await this.store.write(ACCESS_FILE, file)
      } catch (error) {
        this.users = users
        this.assignments = assignments
        throw error
      }
      if (affected.size > 0) this.emit(affected)
      return affected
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

function parseFile(raw: unknown): { users: StoredUser[]; assignments: Assignment[] } {
  const users: StoredUser[] = []
  const assignments: Assignment[] = []
  if (typeof raw !== 'object' || raw === null) return { users, assignments }
  const file = raw as { users?: unknown; assignments?: unknown }
  const seen = new Set<string>()
  if (Array.isArray(file.users)) {
    for (const entry of file.users as unknown[]) {
      const o = (entry ?? {}) as Record<string, unknown>
      if (!validString(o['sub'], MAX_SUB_LENGTH) || seen.has(o['sub'])) continue
      const user: StoredUser = {
        sub: o['sub'],
        name: validString(o['name'], MAX_NAME_LENGTH) ? o['name'] : o['sub'],
        lastSignInAt: typeof o['lastSignInAt'] === 'string' ? o['lastSignInAt'] : null
      }
      if (validString(o['email'], MAX_EMAIL_LENGTH)) user.email = o['email']
      seen.add(user.sub)
      users.push(user)
    }
  }
  if (Array.isArray(file.assignments)) {
    for (const entry of file.assignments as unknown[]) {
      const o = (entry ?? {}) as Record<string, unknown>
      const { sub, connectionId, access } = o
      if (!validString(sub, MAX_SUB_LENGTH) || !validString(connectionId, 1024)) continue
      if (!(ACCESS_LEVELS as readonly unknown[]).includes(access)) continue
      if (assignments.some((a) => a.sub === sub && a.connectionId === connectionId)) continue
      assignments.push({ sub, connectionId, access: access as AccessLevel })
    }
  }
  return { users, assignments }
}
