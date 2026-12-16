/**
 * Pure helpers of the Users and roles tab (features/users-and-roles.md): filters, role
 * lists, password generation and strength, custom data and privilege forms. No React, no
 * IPC; unit-tested.
 */
import { fromIpc, toIpc, type EjsonPayload } from '@shared/bson-serialize'
import { parseShellField } from '@shared/query/parse-shell'
import { formatShellValue } from '@shared/query/shell-format'
import type {
  Privilege,
  PrivilegeResource,
  RoleRef,
  RoleSummary,
  UserMechanism,
  UserSummary
} from '@shared/types/users'

/** `role @ db`, as the list shows it (and as the filter matches it). */
export function roleLabel(ref: RoleRef): string {
  return `${ref.role} @ ${ref.db}`
}

export function roleKey(ref: RoleRef): string {
  return JSON.stringify([ref.role, ref.db])
}

export function sameRole(a: RoleRef, b: RoleRef): boolean {
  return a.role === b.role && a.db === b.db
}

/** Users whose name, authentication database or one of whose roles contains `text`. */
export function filterUsers(users: readonly UserSummary[], text: string): UserSummary[] {
  const query = text.trim().toLowerCase()
  if (query === '') return [...users]
  return users.filter(
    (u) =>
      u.user.toLowerCase().includes(query) ||
      u.roles.some(
        (r) => roleLabel(r).toLowerCase().includes(query) || r.role.toLowerCase() === query
      )
  )
}

/** Roles whose name, database or one of whose inherited roles contains `text`. */
export function filterRoles(roles: readonly RoleSummary[], text: string): RoleSummary[] {
  const query = text.trim().toLowerCase()
  if (query === '') return [...roles]
  return roles.filter(
    (r) =>
      roleLabel(r).toLowerCase().includes(query) ||
      r.roles.some((inherited) => roleLabel(inherited).toLowerCase().includes(query))
  )
}

/** Adds a role unless it is already in the list. */
export function addRole(list: readonly RoleRef[], role: RoleRef): RoleRef[] {
  return list.some((r) => sameRole(r, role)) ? [...list] : [...list, role]
}

export function removeRole(list: readonly RoleRef[], role: RoleRef): RoleRef[] {
  return list.filter((r) => !sameRole(r, role))
}

/** Roles to grant and to revoke to go from `current` to `next`. */
export function diffRoles(
  current: readonly RoleRef[],
  next: readonly RoleRef[]
): { grant: RoleRef[]; revoke: RoleRef[] } {
  return {
    grant: next.filter((r) => !current.some((c) => sameRole(c, r))),
    revoke: current.filter((c) => !next.some((r) => sameRole(c, r)))
  }
}

/** Whether `next` only keeps mechanisms the user already has (no new password needed). */
export function mechanismsSubset(current: readonly string[], next: readonly string[]): boolean {
  return next.every((m) => current.includes(m))
}

export function sameMechanisms(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((m) => b.includes(m))
}

export function toggleMechanism(
  list: readonly UserMechanism[],
  mechanism: UserMechanism,
  on: boolean
): UserMechanism[] {
  const without = list.filter((m) => m !== mechanism)
  return on ? [...without, mechanism] : without
}

// ---------------------------------------------------------------------------------------
// Passwords

/** Characters of generated passwords: no look-alikes (0/O, 1/l/I), no quotes or spaces. */
export const PASSWORD_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#%+-=?@^_'

export const GENERATED_PASSWORD_LENGTH = 24

/** Fills an array with random 32-bit values (crypto.getRandomValues in the app). */
export type RandomSource = (values: Uint32Array<ArrayBuffer>) => void

/** A random password with an unbiased choice of characters (rejection sampling). */
export function generatePassword(
  random: RandomSource,
  length = GENERATED_PASSWORD_LENGTH,
  alphabet = PASSWORD_ALPHABET
): string {
  const size = alphabet.length
  // Largest multiple of `size` below 2^32: values above it would favour the first characters.
  const limit = Math.floor(0x1_0000_0000 / size) * size
  let result = ''
  const buffer = new Uint32Array(length * 2)
  while (result.length < length) {
    random(buffer)
    for (const value of buffer) {
      if (value >= limit) continue
      result += alphabet[value % size]
      if (result.length === length) break
    }
  }
  return result
}

export type PasswordStrength = 'empty' | 'weak' | 'fair' | 'strong'

/**
 * A rough strength hint (not a guarantee): length and the number of character classes
 * (lower case, upper case, digits, symbols).
 */
export function passwordStrength(password: string): PasswordStrength {
  if (password.length === 0) return 'empty'
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((re) => re.test(password)).length
  if (password.length >= 16 && classes >= 2) return 'strong'
  if (password.length >= 12 && classes >= 3) return 'strong'
  if (password.length >= 10 && classes >= 2) return 'fair'
  if (password.length >= 8 && classes >= 3) return 'fair'
  return 'weak'
}

// ---------------------------------------------------------------------------------------
// Custom data

export type CustomDataResult =
  | { ok: true; value: EjsonPayload | undefined }
  | { ok: false; code: string; position?: { line: number; column: number } }

/**
 * Parses custom data typed in shell syntax (never evaluated as code). Empty text means "no
 * custom data" (`undefined`), or an empty document when `emptyAsDocument` (to clear it).
 */
export function parseCustomData(text: string, emptyAsDocument = false): CustomDataResult {
  if (text.trim() === '') return { ok: true, value: emptyAsDocument ? toIpc({}) : undefined }
  const parsed = parseShellField(text, 'filter')
  if (!parsed.ok) {
    return parsed.error.position
      ? { ok: false, code: parsed.error.code, position: parsed.error.position }
      : { ok: false, code: parsed.error.code }
  }
  return { ok: true, value: toIpc(parsed.value) }
}

/** Custom data in shell syntax for the editor ('' when there is none). */
export function formatCustomData(payload: EjsonPayload | undefined): string {
  if (payload === undefined) return ''
  const value = fromIpc(payload)
  if (typeof value === 'object' && value !== null && Object.keys(value).length === 0) return ''
  return formatShellValue(value, 2)
}

// ---------------------------------------------------------------------------------------
// Privileges

export type ResourceKind = 'database' | 'cluster' | 'anyResource'

/** One privilege row of the role editor. */
export interface PrivilegeDraft {
  id: string
  kind: ResourceKind
  /** Database ('' = every database). Only for `database`. */
  db: string
  /** Collection ('' = every collection). Only for `database`. */
  collection: string
  actions: string[]
}

export function resourceKind(resource: PrivilegeResource): ResourceKind {
  if ('cluster' in resource) return 'cluster'
  if ('anyResource' in resource) return 'anyResource'
  return 'database'
}

export function toPrivilegeDraft(privilege: Privilege, id: string): PrivilegeDraft {
  const { resource } = privilege
  return {
    id,
    kind: resourceKind(resource),
    db: 'db' in resource ? resource.db : '',
    collection: 'collection' in resource ? resource.collection : '',
    actions: [...privilege.actions]
  }
}

export function fromPrivilegeDraft(draft: PrivilegeDraft): Privilege {
  const resource: PrivilegeResource =
    draft.kind === 'cluster'
      ? { cluster: true }
      : draft.kind === 'anyResource'
        ? { anyResource: true }
        : { db: draft.db, collection: draft.collection }
  return { resource, actions: [...draft.actions] }
}

/** Problems of a role form, as i18n keys of the `users` namespace. */
export interface RoleFormErrors {
  name?: string
  /** Index of the first privilege without actions. */
  privilegeWithoutActions?: number
}

export function validateRoleForm(
  name: string,
  privileges: readonly PrivilegeDraft[]
): RoleFormErrors {
  const errors: RoleFormErrors = {}
  if (name.trim() === '') errors.name = 'roleForm.nameRequired'
  const empty = privileges.findIndex((p) => p.actions.length === 0)
  if (empty !== -1) errors.privilegeWithoutActions = empty
  return errors
}

/** `{ db: "shop", collection: "" }` → a short readable resource description key + values. */
export function describeResource(resource: PrivilegeResource): {
  key: string
  values: Record<string, string>
} {
  if ('cluster' in resource) return { key: 'resource.cluster', values: {} }
  if ('anyResource' in resource) return { key: 'resource.anyResource', values: {} }
  if (resource.db === '' && resource.collection === '') {
    return { key: 'resource.everything', values: {} }
  }
  if (resource.db === '') {
    return { key: 'resource.collectionAnyDb', values: { collection: resource.collection } }
  }
  if (resource.collection === '') return { key: 'resource.database', values: { db: resource.db } }
  return {
    key: 'resource.collection',
    values: { namespace: `${resource.db}.${resource.collection}` }
  }
}
