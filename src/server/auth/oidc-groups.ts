/**
 * Reads the groups claim of an OpenID Connect sign-in following the `MONGROVE_OIDC_GROUPS_*`
 * settings (features/server-mode.md, "Groups from an OpenID Connect provider"): where the
 * claim is, its format (array of strings, single string, array of objects) and the
 * normalisation (pattern, case, limits). Pure functions, no I/O.
 */
import { MAX_PROVIDER_NAME_LENGTH, MAX_SIGN_IN_GROUP_VALUES } from '@shared/types/auth'

export const OIDC_GROUPS_SOURCES = ['id_token', 'userinfo', 'both'] as const
export type OidcGroupsSource = (typeof OIDC_GROUPS_SOURCES)[number]
export const OIDC_GROUPS_CASES = ['preserve', 'lower'] as const
export type OidcGroupsCase = (typeof OIDC_GROUPS_CASES)[number]

export interface OidcGroupsSettings {
  /** Claim name: exact top-level name first, then a dotted path. */
  claim: string
  source: OidcGroupsSource
  /** `auto` (commas, semicolons, whitespace) or a fixed separator, for a single string. */
  separator: string
  /** Property holding the group name, for an array of objects. */
  field: string
  case: OidcGroupsCase
  /** One capture group that extracts the name; values that do not match are ignored. */
  pattern?: RegExp
}

export const DEFAULT_OIDC_GROUPS: OidcGroupsSettings = {
  claim: 'groups',
  source: 'both',
  separator: 'auto',
  field: 'name',
  case: 'preserve'
}

/** Raw values longer than this are not even matched against the pattern. */
const MAX_RAW_VALUE_LENGTH = 4096

export type Claims = Readonly<Record<string, unknown>>

/** What was dropped while reading the claim: counts only, never the values. */
export interface GroupsReport {
  /** Values of an unsupported type (numbers, nested arrays, objects without the field…). */
  ignoredTypes: number
  /** Values that did not match `MONGROVE_OIDC_GROUPS_PATTERN`. */
  unmatched: number
  /** Values over 256 characters after normalisation. */
  tooLong: number
  /** Values past the limit of 500. */
  overLimit: number
}

/**
 * The claim `name` of `claims`: an exact top-level claim first (so namespaced claims such as
 * `https://example.com/groups` work), otherwise a dotted path (`realm_access.roles`).
 */
export function lookupClaim(claims: Claims | undefined, name: string): unknown {
  if (!claims) return undefined
  if (Object.prototype.hasOwnProperty.call(claims, name)) return claims[name]
  if (!name.includes('.')) return undefined
  let current: unknown = claims
  for (const segment of name.split('.')) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) {
      return undefined
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) return undefined
    current = (current as Record<string, unknown>)[segment]
  }
  return current
}

function splitString(value: string, separator: string): string[] {
  return separator === 'auto' ? value.split(/[,;\s]+/) : value.split(separator)
}

/** Turns one claim value (any format) into raw strings, counting what it cannot use. */
function flatten(
  value: unknown,
  settings: OidcGroupsSettings,
  report: GroupsReport,
  out: string[]
): void {
  if (value === undefined || value === null) return
  if (typeof value === 'string') {
    out.push(...splitString(value, settings.separator))
    return
  }
  if (!Array.isArray(value)) {
    report.ignoredTypes++
    return
  }
  for (const entry of value as unknown[]) {
    if (typeof entry === 'string') {
      out.push(entry)
    } else if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
      const field = (entry as Record<string, unknown>)[settings.field]
      if (typeof field === 'string') out.push(field)
      else report.ignoredTypes++
    } else {
      report.ignoredTypes++
    }
  }
}

/**
 * The normalised groups claim values of a sign-in: read from the ID token and/or the
 * UserInfo response (merged with `both`), flattened, trimmed, passed through the pattern
 * and the case rule, without empty values, values over 256 characters or duplicates, at
 * most 500, sorted.
 */
export function extractGroups(
  sources: { idToken?: Claims; userinfo?: Claims },
  settings: OidcGroupsSettings
): { groups: string[]; report: GroupsReport } {
  const report: GroupsReport = { ignoredTypes: 0, unmatched: 0, tooLong: 0, overLimit: 0 }
  const raw: string[] = []
  if (settings.source !== 'userinfo') {
    flatten(lookupClaim(sources.idToken, settings.claim), settings, report, raw)
  }
  if (settings.source !== 'id_token') {
    flatten(lookupClaim(sources.userinfo, settings.claim), settings, report, raw)
  }
  const kept = new Set<string>()
  for (const entry of raw) {
    let value = entry.trim()
    if (value === '') continue
    if (value.length > MAX_RAW_VALUE_LENGTH) {
      report.tooLong++
      continue
    }
    if (settings.pattern) {
      const match = settings.pattern.exec(value)
      const captured = match?.[1]
      if (captured === undefined) {
        report.unmatched++
        continue
      }
      value = captured.trim()
      if (value === '') continue
    }
    if (settings.case === 'lower') value = value.toLowerCase()
    if (value.length > MAX_PROVIDER_NAME_LENGTH) {
      report.tooLong++
      continue
    }
    if (kept.has(value)) continue
    if (kept.size >= MAX_SIGN_IN_GROUP_VALUES) {
      report.overLimit++
      continue
    }
    kept.add(value)
  }
  return { groups: [...kept].sort(), report }
}

/** Number of capture groups of a regular expression source (0 when it does not compile). */
export function captureGroupCount(source: string): number {
  // An empty alternative always matches, and the result has one slot per capture group.
  const match = new RegExp(`${source}|`).exec('')
  return match ? match.length - 1 : 0
}
