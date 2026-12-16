import type { SavedConnection } from '@shared/types/connection'
import { useAccessContext } from '../access/hooks'
import { canWrite, type AccessContext } from '../access/permissions'
import { useSavedConnection } from '../connections/store'
import { useDatabaseAdminStore } from './store'

/**
 * What the tree offers for database and collection changes on a connection:
 * - `noAccess`: read-only access (server mode): the actions are disabled, nothing unlocks them;
 * - `locked`: the connection opens read-only by default: the actions are disabled until
 *   *Unlock database changes* (asks first on production connections);
 * - `unlocked`: the actions are available (each destructive one still asks for confirmation).
 */
export type AdminAccess = 'noAccess' | 'locked' | 'unlocked'

export function adminAccess(
  ctx: AccessContext,
  connection: SavedConnection | undefined,
  unlocked: boolean
): AdminAccess {
  if (!canWrite(ctx, connection)) return 'noAccess'
  if (connection?.config.appearance.readOnlyByDefault && !unlocked) return 'locked'
  return 'unlocked'
}

export function useAdminAccess(connectionId: string): AdminAccess {
  const ctx = useAccessContext()
  const connection = useSavedConnection(connectionId)
  const unlocked = useDatabaseAdminStore((s) => s.unlocked[connectionId] === true)
  return adminAccess(ctx, connection, unlocked)
}

/** Whether drops on this connection need the name typed (`appearance.typedConfirmation`). */
export function useTypedConfirmation(connectionId: string): boolean {
  return useSavedConnection(connectionId)?.config.appearance.typedConfirmation === true
}
