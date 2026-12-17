import { create } from 'zustand'
import type {
  AccessLevel,
  AddUserRequest,
  AdminGroup,
  Assignment,
  AssignmentSubject,
  KnownUser,
  LinkProviderNameRequest,
  SaveGroupRequest,
  SetAssignmentRequest,
  SetGroupMembersRequest,
  SetShellGrantRequest
} from '@shared/types/auth'
import {
  groupSubject,
  subjectKey,
  unlinkedEntries,
  userSubject,
  withAssignment,
  withLinkedValues,
  withLocalMembers,
  withoutSubject
} from './matrix'
import { shellGrantOf, shellSavingKey, withShellGrant } from './shell-grant'

/** The admin calls of `window.api` used here (a fake in tests). */
export interface AdminApi {
  listUsers(): Promise<KnownUser[]>
  addUser(request: AddUserRequest): Promise<KnownUser>
  removeUser(sub: string): Promise<void>
  listAssignments(): Promise<Assignment[]>
  setAssignment(request: SetAssignmentRequest): Promise<void>
  setShellGrant(request: SetShellGrantRequest): Promise<void>
  listGroups(): Promise<AdminGroup[]>
  saveGroup(request: SaveGroupRequest): Promise<AdminGroup>
  deleteGroup(id: string): Promise<void>
  setGroupMembers(request: SetGroupMembersRequest): Promise<AdminGroup>
  linkProviderName(request: LinkProviderNameRequest): Promise<AdminGroup>
}

export interface AdminState {
  users: KnownUser[]
  assignments: Assignment[]
  groups: AdminGroup[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Error of the last load. */
  loadError: unknown
  /** Error of the last change that was rolled back (shown in the toolbar). */
  changeError: unknown
  /** Cells and groups being saved (keys from `savingKey` / `groupSavingKey`). */
  saving: Record<string, true>
  load: () => Promise<void>
  /** Optimistic: the cell changes now and goes back if the server refuses. */
  setAccess: (
    subject: AssignmentSubject,
    connectionId: string,
    access: AccessLevel | null
  ) => Promise<void>
  /**
   * Grants or revokes SmartShell to a user or a group. Optimistic: the toggle and the users'
   * effective permission change now and go back if the server refuses (error in
   * `changeError`). The confirmation of a grant is the caller's.
   */
  setShellGrant: (subject: AssignmentSubject, granted: boolean) => Promise<void>
  addUser: (request: AddUserRequest) => Promise<KnownUser>
  /** Adds or replaces a user the server returned (a created local account). */
  putUser: (user: KnownUser) => void
  /** Reloads the users quietly (after a local account action). */
  refreshUsers: () => Promise<void>
  removeUser: (sub: string) => Promise<void>
  /**
   * Creates or edits a group, with its provider names. Optimistic: the list changes now
   * (values that become provider names leave "From sign-in") and goes back if the server
   * refuses (the error is rethrown for the dialog). Creating a group from a sign-in value is
   * a save with that value as the first provider name.
   */
  saveGroup: (request: SaveGroupRequest) => Promise<AdminGroup>
  /** Optimistic: the group, its assignments and memberships go now, back on failure. */
  deleteGroup: (id: string) => Promise<void>
  /** Optimistic: replaces the local members now, back on failure (error in `changeError`). */
  setGroupMembers: (id: string, members: string[]) => Promise<void>
  /**
   * Links a sign-in value to a group (adds it to the group's provider names). Optimistic:
   * the value leaves "From sign-in" and its users join the group now; everything goes back
   * if the server refuses (error in `changeError`).
   */
  linkProviderName: (value: string, groupId: string) => Promise<void>
  clearChangeError: () => void
}

export function savingKey(subject: AssignmentSubject, connectionId: string): string {
  return JSON.stringify([subjectKey(subject), connectionId])
}

export function groupSavingKey(id: string): string {
  return JSON.stringify(['group', id])
}

function adminApi(): AdminApi {
  return window.api.admin
}

function withoutKey(saving: Record<string, true>, key: string): Record<string, true> {
  const next = { ...saving }
  delete next[key]
  return next
}

function upsertGroup(groups: readonly AdminGroup[], group: AdminGroup): AdminGroup[] {
  const index = groups.findIndex((g) => g.id === group.id)
  if (index === -1) return [...groups, group]
  return groups.map((g, i) => (i === index ? group : g))
}

/** Users, groups, assignments and their changes, for the Administration page. */
export function createAdminStore(api: () => AdminApi = adminApi) {
  return create<AdminState>()((set, get) => {
    /** Reloads users (their groups and admin status depend on group changes) quietly. */
    const refreshUsers = async (): Promise<void> => {
      try {
        const users = await api().listUsers()
        set({ users })
      } catch {
        // Kept as they are; the next load or change refreshes them.
      }
    }

    /**
     * Reloads users and groups quietly after provider names changed: removed names bring
     * values back to "From sign-in", which only the server can tell exactly.
     */
    const refreshResolution = async (): Promise<void> => {
      try {
        const [users, groups] = await Promise.all([api().listUsers(), api().listGroups()])
        set({ users, groups })
      } catch {
        // Kept as they are; the next load or change refreshes them.
      }
    }

    return {
      users: [],
      assignments: [],
      groups: [],
      status: 'idle',
      loadError: null,
      changeError: null,
      saving: {},

      load: async () => {
        set({ status: get().status === 'ready' ? 'ready' : 'loading', loadError: null })
        try {
          const [users, assignments, groups] = await Promise.all([
            api().listUsers(),
            api().listAssignments(),
            api().listGroups()
          ])
          set({ users, assignments, groups, status: 'ready' })
        } catch (error) {
          set({ status: 'error', loadError: error })
        }
      },

      setAccess: async (subject, connectionId, access) => {
        const key = savingKey(subject, connectionId)
        const before = get().assignments.find(
          (a) => a.connectionId === connectionId && subjectKey(a.subject) === subjectKey(subject)
        )
        set((state) => ({
          assignments: withAssignment(state.assignments, subject, connectionId, access),
          saving: { ...state.saving, [key]: true },
          changeError: null
        }))
        try {
          await api().setAssignment({ subject, connectionId, access })
        } catch (error) {
          // Roll back this cell only: other cells may have changed meanwhile.
          set((state) => ({
            assignments: withAssignment(
              state.assignments,
              subject,
              connectionId,
              before?.access ?? null
            ),
            changeError: error
          }))
        } finally {
          set((state) => ({ saving: withoutKey(state.saving, key) }))
        }
      },

      setShellGrant: async (subject, granted) => {
        const key = shellSavingKey(subject)
        const before = shellGrantOf(get().users, get().groups, subject)
        set((state) => ({
          ...withShellGrant(state.users, state.groups, subject, granted),
          saving: { ...state.saving, [key]: true },
          changeError: null
        }))
        try {
          await api().setShellGrant({ subject, granted })
        } catch (error) {
          set((state) => ({
            ...withShellGrant(state.users, state.groups, subject, before),
            changeError: error
          }))
          return
        } finally {
          set((state) => ({ saving: withoutKey(state.saving, key) }))
        }
        // The effective permission of a group's members: take the server's view.
        if (subject.kind === 'group') await refreshUsers()
      },

      addUser: async (request) => {
        const user = await api().addUser(request)
        set((state) => ({
          users: [...state.users.filter((u) => u.sub !== user.sub), user]
        }))
        return user
      },

      putUser: (user) =>
        set((state) => ({ users: [...state.users.filter((u) => u.sub !== user.sub), user] })),

      refreshUsers,

      removeUser: async (sub) => {
        await api().removeUser(sub)
        set((state) => ({
          users: state.users.filter((u) => u.sub !== sub),
          assignments: withoutSubject(state.assignments, userSubject(sub)),
          groups: state.groups.map((g) =>
            g.members.includes(sub) ? { ...g, members: g.members.filter((m) => m !== sub) } : g
          )
        }))
      },

      saveGroup: async (request) => {
        const key = groupSavingKey(request.id)
        const before = get()
        const previous = before.groups.find((g) => g.id === request.id)
        // An unmanaged entry with this id (a sign-in value) becomes the group.
        const previousManaged = previous?.managed === true ? previous : undefined
        const providerNames = request.providerNames ?? previousManaged?.providerNames ?? []
        const added = providerNames.filter((n) => !previousManaged?.providerNames.includes(n))
        const removed = (previousManaged?.providerNames ?? []).some(
          (n) => !providerNames.includes(n)
        )
        const draft: AdminGroup = {
          id: request.id,
          name: request.name,
          managed: true,
          isAdminGroup: previous?.isAdminGroup ?? false,
          providerNames: [...providerNames].sort(),
          members: previous?.members ?? [],
          signInMembers: previous?.signInMembers ?? [],
          smartShell: previousManaged?.smartShell ?? false
        }
        if (request.description !== undefined) draft.description = request.description
        // Values that become provider names leave "From sign-in" (kept to restore them).
        const taken = before.groups.filter(
          (g) => !g.managed && g.id !== request.id && added.includes(g.id)
        )
        set((state) => {
          const linked = withLinkedValues(
            upsertGroup(state.groups, {
              ...draft,
              providerNames: draft.providerNames.filter((n) => !added.includes(n))
            }),
            state.users,
            request.id,
            added
          )
          return {
            groups: linked.groups,
            users: linked.users,
            saving: { ...state.saving, [key]: true },
            changeError: null
          }
        })
        try {
          const saved = await api().saveGroup(request)
          set((state) => ({ groups: upsertGroup(state.groups, saved) }))
          if (added.length > 0 || removed) await refreshResolution()
          return saved
        } catch (error) {
          set((state) => {
            const groups = previous
              ? upsertGroup(state.groups, previous)
              : state.groups.filter((g) => g.id !== request.id)
            return {
              groups: [...groups, ...taken.filter((t) => !groups.some((g) => g.id === t.id))],
              users: added.length > 0 ? before.users : state.users
            }
          })
          throw error
        } finally {
          set((state) => ({ saving: withoutKey(state.saving, key) }))
        }
      },

      linkProviderName: async (value, groupId) => {
        const key = groupSavingKey(groupId)
        const before = get()
        if (!before.groups.some((g) => g.id === groupId && g.managed)) return
        const entry = before.groups.find((g) => g.id === value && !g.managed)
        const target = before.groups.find((g) => g.id === groupId)
        set((state) => ({
          ...withLinkedValues(state.groups, state.users, groupId, [value]),
          saving: { ...state.saving, [key]: true },
          changeError: null
        }))
        try {
          const saved = await api().linkProviderName({ value, groupId })
          set((state) => ({ groups: upsertGroup(state.groups, saved) }))
        } catch (error) {
          set((state) => {
            let groups = target ? upsertGroup(state.groups, target) : state.groups
            if (entry && !groups.some((g) => g.id === entry.id)) groups = [...groups, entry]
            return { groups, users: before.users, changeError: error }
          })
          return
        } finally {
          set((state) => ({ saving: withoutKey(state.saving, key) }))
        }
        // Admin status may follow from an admin group: take the server's view.
        await refreshUsers()
      },

      deleteGroup: async (id) => {
        const before = get()
        const group = before.groups.find((g) => g.id === id)
        const subject = groupSubject(id)
        set((state) => {
          // Members from sign-in keep the group in their claim: it is listed as unmanaged.
          // Its provider names that users received are listed as "From sign-in" again.
          const remaining =
            group && group.signInMembers.length > 0
              ? upsertGroup(state.groups, {
                  id,
                  name: id,
                  managed: false,
                  isAdminGroup: group.isAdminGroup,
                  providerNames: [],
                  members: [],
                  smartShell: false,
                  signInMembers: group.signInMembers.filter((sub) =>
                    state.users.some((u) => u.sub === sub && u.lastSignInGroups.includes(id))
                  )
                })
              : state.groups.filter((g) => g.id !== id)
          const groups = group
            ? [...remaining, ...unlinkedEntries(group, state.users, remaining)].filter(
                (g) => g.managed || g.signInMembers.length > 0
              )
            : remaining
          return {
            groups,
            assignments: withoutSubject(state.assignments, subject),
            users: withLocalMembers(state.users, id, []),
            changeError: null
          }
        })
        try {
          await api().deleteGroup(id)
        } catch (error) {
          set((state) => ({
            groups: group
              ? upsertGroup(
                  state.groups.filter((g) => g.managed || !group.providerNames.includes(g.id)),
                  group
                )
              : state.groups,
            assignments: [
              ...state.assignments,
              ...before.assignments.filter((a) => a.subject.kind === 'group' && a.subject.id === id)
            ],
            users: group ? withLocalMembers(state.users, id, group.members) : state.users
          }))
          throw error
        }
        await refreshUsers()
      },

      setGroupMembers: async (id, members) => {
        const key = groupSavingKey(id)
        const previous = get().groups.find((g) => g.id === id)
        if (!previous) return
        set((state) => ({
          groups: upsertGroup(state.groups, { ...previous, members: [...members].sort() }),
          users: withLocalMembers(state.users, id, members),
          saving: { ...state.saving, [key]: true },
          changeError: null
        }))
        try {
          const saved = await api().setGroupMembers({ id, members })
          set((state) => ({ groups: upsertGroup(state.groups, saved) }))
        } catch (error) {
          set((state) => ({
            groups: upsertGroup(state.groups, previous),
            users: withLocalMembers(state.users, id, previous.members),
            changeError: error
          }))
          return
        } finally {
          set((state) => ({ saving: withoutKey(state.saving, key) }))
        }
        // Admin status may follow from an admin group: take the server's view.
        await refreshUsers()
      },

      clearChangeError: () => set({ changeError: null })
    }
  })
}

export const useAdminStore = createAdminStore()
