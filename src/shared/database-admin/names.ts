/**
 * Naming rules for new databases and collections (features/database-management.md). Shared
 * by the dialogs (live validation) and main (which always checks again). Each function
 * returns an error code of `DATABASE_ADMIN_ERROR_CODES`, or null when the name is valid.
 */
import { DATABASE_ADMIN_ERROR_CODES as CODES } from '../types/database-admin'

/** MongoDB: database names are shorter than 64 bytes. */
export const MAX_DATABASE_NAME_BYTES = 63
/** MongoDB 4.4+: `<database>.<collection>` is at most 255 bytes. */
export const MAX_NAMESPACE_BYTES = 255

/** Characters refused in database names (the union of the Unix and Windows rules). */
const DATABASE_FORBIDDEN = /[/\\. "$*<>:|?\0]/

const encoder = new TextEncoder()
const byteLength = (text: string): number => encoder.encode(text).length

export function databaseNameError(name: string): string | null {
  if (name.length === 0) return CODES.nameEmpty
  if (DATABASE_FORBIDDEN.test(name)) return CODES.nameInvalidChars
  if (byteLength(name) > MAX_DATABASE_NAME_BYTES) return CODES.nameTooLong
  return null
}

/**
 * Rules of a collection or view name in `database`: not empty, no `$` and no null
 * character, no `system.` prefix (reserved by MongoDB), namespace within 255 bytes.
 */
export function collectionNameError(database: string, name: string): string | null {
  if (name.length === 0) return CODES.nameEmpty
  if (name.includes('$') || name.includes('\0')) return CODES.nameInvalidChars
  if (name.startsWith('system.')) return CODES.nameSystem
  if (byteLength(`${database}.${name}`) > MAX_NAMESPACE_BYTES) return CODES.nameTooLong
  return null
}
