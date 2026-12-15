import { create } from 'zustand'
import type {
  AccessLevel,
  AddUserRequest,
  AdminGroup,
  Assignment,
  AssignmentSubject,
  KnownUser,
  SaveGroupRequest,
  SetAssignmentRequest,
  SetGroupMembersRequest
} from '@shared/types/auth'
import {
  groupSubject,
  subjectKey,
  userSubject,
  withAssignment,
  withLocalMembers,
  withoutSubject
} from './matrix'

/** The admin calls of `window.api` used here (a fake in tests). */
export interface AdminApi {
  listUsers(): Promise<KnownUser[]>
  addUser(request: AddUserRequest): Promise<KnownUser>
  removeUser(sub: string): Promise<void>
  listAssignments(): Promise<Assignment[]>
  setAssignment(request: SetAssignmentRequest): Promise<void>
  listGroups(): Promise<AdminGroup[]>
  saveGroup(request: SaveGroupRequest): Promise<AdminGroup>
  deleteGroup(id: string): Promise<void>
  setGroupMembers(request: SetGroupMembersRequest): Promise<AdminGroup>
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
  addUser: (request: AddUserRequest) => Promise<KnownUser>
  removeUser: (sub: string) => Promise<void>
  /**
   * Creates or edits a group. Optimistic: the list changes now and goes back if the server
   * refuses (the error is rethrown for the dialog).
   */
  saveGroup: (request: SaveGroupRequest) => Promise<AdminGroup>
  /** Optimistic: the group, its assignments and memberships go now, back on failure. */
  deleteGroup: (id: string) => Promise<void>
  /** Optimistic: replaces the local members now, back on failure (error in `changeError`). */
  setGroupMembers: (id: string, members: string[]) => Promise<void>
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

      addUser: async (request) => {
        const user = await api().addUser(request)
        set((state) => ({
          users: [...state.users.filter((u) => u.sub !== user.sub), user]
        }))
        return user
      },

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
        const previous = get().groups.find((g) => g.id === request.id)
        const draft: AdminGroup = {
          id: request.id,
          name: request.name,
          managed: true,
          isAdminGroup: previous?.isAdminGroup ?? false,
          members: previous?.members ?? [],
          signInMembers: previous?.signInMembers ?? []
        }
        if (request.description !== undefined) draft.description = request.description
        set((state) => ({
          groups: upsertGroup(state.groups, draft),
          saving: { ...state.saving, [key]: true },
          changeError: null
        }))
        try {
          const saved = await api().saveGroup(request)
          set((state) => ({ groups: upsertGroup(state.groups, saved) }))
          return saved
        } catch (error) {
          set((state) => ({
            groups: previous
              ? upsertGroup(state.groups, previous)
              : state.groups.filter((g) => g.id !== request.id)
          }))
          throw error
        } finally {
          set((state) => ({ saving: withoutKey(state.saving, key) }))
        }
      },

      deleteGroup: async (id) => {
        const before = get()
        const group = before.groups.find((g) => g.id === id)
        const subject = groupSubject(id)
        set((state) => {
          // Members from sign-in keep the group in their claim: it is listed as unmanaged.
          const groups =
            group && group.signInMembers.length > 0
              ? upsertGroup(state.groups, {
                  id,
                  name: id,
                  managed: false,
                  isAdminGroup: group.isAdminGroup,
                  members: [],
                  signInMembers: group.signInMembers
                })
              : state.groups.filter((g) => g.id !== id)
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
            groups: group ? upsertGroup(state.groups, group) : state.groups,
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
