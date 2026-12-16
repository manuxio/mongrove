import { useShallow } from 'zustand/react/shallow'
import type { AccessLevel } from '@shared/types/auth'
import { useAppMode } from '@renderer/platform/mode'
import { useSavedConnection } from '../connections/store'
import {
  accessBadgeLevel,
  canAdminister,
  canManageConnections,
  canManageMongoUsers,
  canUseShell,
  canWrite,
  type AccessContext
} from './permissions'

export function useAccessContext(): AccessContext {
  return useAppMode(useShallow((state) => ({ mode: state.mode, user: state.user })))
}

export function useCanManageConnections(): boolean {
  return canManageConnections(useAccessContext())
}

/** SmartShell entries are shown (desktop app, server admins and granted users). */
export function useCanUseShell(): boolean {
  return canUseShell(useAccessContext())
}

/** MongoDB users and roles may be changed through this connection. */
export function useCanManageMongoUsers(connectionId: string | null | undefined): boolean {
  const ctx = useAccessContext()
  const connection = useSavedConnection(connectionId)
  return canManageMongoUsers(ctx, connection)
}

export function useCanAdminister(): boolean {
  return canAdminister(useAccessContext())
}

/** Whether the user may write through this connection (false while it is unknown). */
export function useCanWrite(connectionId: string | null | undefined): boolean {
  const ctx = useAccessContext()
  const connection = useSavedConnection(connectionId)
  return canWrite(ctx, connection)
}

export function useAccessBadgeLevel(connectionId: string | null | undefined): AccessLevel | null {
  const ctx = useAccessContext()
  const connection = useSavedConnection(connectionId)
  return connection ? accessBadgeLevel(ctx, connection) : null
}
