import { create } from 'zustand'
import type { AccessLevel, AddUserRequest, Assignment, KnownUser } from '@shared/types/auth'
import { withAssignment, withoutUser } from './matrix'

/** The admin calls of `window.api` used here (a fake in tests). */
export interface AdminApi {
  listUsers(): Promise<KnownUser[]>
  addUser(request: AddUserRequest): Promise<KnownUser>
  removeUser(sub: string): Promise<void>
  listAssignments(): Promise<Assignment[]>
  setAssignment(request: {
    sub: string
    connectionId: string
    access: AccessLevel | null
  }): Promise<void>
}

export interface AdminState {
  users: KnownUser[]
  assignments: Assignment[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Error of the last load. */
  loadError: unknown
  /** Error of the last change that was rolled back (shown above the matrix). */
  changeError: unknown
  /** Cells being saved (`sub` + connection id keys, see `savingKey`). */
  saving: Record<string, true>
  load: () => Promise<void>
  /** Optimistic: the cell changes now and goes back if the server refuses. */
  setAccess: (sub: string, connectionId: string, access: AccessLevel | null) => Promise<void>
  addUser: (request: AddUserRequest) => Promise<KnownUser>
  removeUser: (sub: string) => Promise<void>
  clearChangeError: () => void
}

export function savingKey(sub: string, connectionId: string): string {
  return JSON.stringify([sub, connectionId])
}

function adminApi(): AdminApi {
  return window.api.admin
}

/** Users, assignments and their changes, for the Administration page. */
export function createAdminStore(api: () => AdminApi = adminApi) {
  return create<AdminState>()((set, get) => ({
    users: [],
    assignments: [],
    status: 'idle',
    loadError: null,
    changeError: null,
    saving: {},

    load: async () => {
      set({ status: get().status === 'ready' ? 'ready' : 'loading', loadError: null })
      try {
        const [users, assignments] = await Promise.all([api().listUsers(), api().listAssignments()])
        set({ users, assignments, status: 'ready' })
      } catch (error) {
        set({ status: 'error', loadError: error })
      }
    },

    setAccess: async (sub, connectionId, access) => {
      const key = savingKey(sub, connectionId)
      const before = get().assignments.find((a) => a.sub === sub && a.connectionId === connectionId)
      set((state) => ({
        assignments: withAssignment(state.assignments, sub, connectionId, access),
        saving: { ...state.saving, [key]: true },
        changeError: null
      }))
      try {
        await api().setAssignment({ sub, connectionId, access })
      } catch (error) {
        // Roll back this cell only: other cells may have changed meanwhile.
        set((state) => ({
          assignments: withAssignment(state.assignments, sub, connectionId, before?.access ?? null),
          changeError: error
        }))
      } finally {
        set((state) => {
          const saving = { ...state.saving }
          delete saving[key]
          return { saving }
        })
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
        assignments: withoutUser(state.assignments, sub)
      }))
    },

    clearChangeError: () => set({ changeError: null })
  }))
}

export const useAdminStore = createAdminStore()
