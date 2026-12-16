/**
 * What the current user may do (features/server-mode.md, "Authorization"). The server
 * enforces every rule; these helpers only decide what the interface offers.
 */
import type { AccessLevel, CurrentUser } from '@shared/types/auth'
import type { SavedConnection } from '@shared/types/connection'
import type { AppMode } from '@shared/types/settings'

export interface AccessContext {
  mode: AppMode
  user: CurrentUser | null
}

/** Create, edit, duplicate, delete connections and change their safety and appearance. */
export function canManageConnections(ctx: AccessContext): boolean {
  return ctx.mode === 'desktop' || ctx.user?.isAdmin === true
}

/** The Administration page (users and access). Server mode, admins only. */
export function canAdminister(ctx: AccessContext): boolean {
  return ctx.mode === 'server' && ctx.user?.isAdmin === true
}

/**
 * SmartShell (features/smartshell.md, rule 6): always in the desktop app; in server mode,
 * for global admins and the users an admin granted it to (directly or through a group).
 */
export function canUseShell(ctx: AccessContext): boolean {
  return ctx.mode === 'desktop' || ctx.user?.isAdmin === true || ctx.user?.canUseShell === true
}

/**
 * Create, change and drop MongoDB users and roles (features/users-and-roles.md): always in
 * the desktop app; in server mode, global admins only (with write access to the connection).
 */
export function canManageMongoUsers(
  ctx: AccessContext,
  connection: Pick<SavedConnection, 'access'> | undefined
): boolean {
  if (ctx.mode === 'desktop') return true
  return ctx.user?.isAdmin === true && canWrite(ctx, connection)
}

/** Access to one connection: everything in the desktop app and for admins. */
export function connectionAccess(
  ctx: AccessContext,
  connection: Pick<SavedConnection, 'access'> | undefined
): AccessLevel {
  if (ctx.mode === 'desktop' || ctx.user?.isAdmin) return 'readwrite'
  // A non-admin without an explicit level gets the safe one.
  return connection?.access ?? 'read'
}

/** Writes (unlock editing, edits, paste, import, drops, $out / $merge) are possible. */
export function canWrite(
  ctx: AccessContext,
  connection: Pick<SavedConnection, 'access'> | undefined
): boolean {
  return connectionAccess(ctx, connection) === 'readwrite'
}

/**
 * The level to show as a badge next to a connection, or null for no badge (desktop app,
 * admins: they always have read & write).
 */
export function accessBadgeLevel(
  ctx: AccessContext,
  connection: Pick<SavedConnection, 'access'> | undefined
): AccessLevel | null {
  if (ctx.mode !== 'server' || ctx.user?.isAdmin) return null
  return connectionAccess(ctx, connection)
}

/** A tab is locked when its own lock is on, or when the user may not write at all. */
export function effectiveReadOnly(
  tabReadOnly: boolean,
  ctx: AccessContext,
  connection: Pick<SavedConnection, 'access'> | undefined
): boolean {
  return tabReadOnly || !canWrite(ctx, connection)
}
