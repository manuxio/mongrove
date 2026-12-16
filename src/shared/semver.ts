/**
 * Minimal semantic versioning (https://semver.org) for the update check
 * (features/update-check.md): parse and compare, nothing else.
 */

export interface Semver {
  major: number
  minor: number
  patch: number
  /** Pre-release identifiers ("beta.1" → ["beta", "1"]); empty for a stable release. */
  prerelease: string[]
}

const NUMERIC = /^(0|[1-9]\d*)$/
const SEMVER =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

/** Parses "1.2.3", "v1.2.3", "1.2.3-beta.1+build.5"; null if not a valid version. */
export function parseSemver(text: string): Semver | null {
  const match = SEMVER.exec(text.trim())
  if (!match) return null
  const [, major, minor, patch, pre] = match
  const numbers = [major, minor, patch].map(Number)
  if (numbers.some((n) => !Number.isSafeInteger(n))) return null
  const prerelease = pre ? pre.split('.') : []
  // Numeric identifiers must not have leading zeros.
  if (prerelease.some((id) => /^\d+$/.test(id) && !NUMERIC.test(id))) return null
  return { major: numbers[0]!, minor: numbers[1]!, patch: numbers[2]!, prerelease }
}

function compareIdentifiers(a: string, b: string): number {
  const aNum = NUMERIC.test(a)
  const bNum = NUMERIC.test(b)
  if (aNum && bNum) return Math.sign(Number(a) - Number(b))
  // Numeric identifiers have lower precedence than alphanumeric ones.
  if (aNum) return -1
  if (bNum) return 1
  return a < b ? -1 : a > b ? 1 : 0
}

/** Precedence of two parsed versions: negative, 0 or positive (build metadata ignored). */
export function compareSemver(a: Semver, b: Semver): number {
  const core = Math.sign(a.major - b.major || a.minor - b.minor || a.patch - b.patch)
  if (core !== 0) return core
  // A pre-release has lower precedence than the release itself.
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    return Math.sign(b.prerelease.length - a.prerelease.length)
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length)
  for (let i = 0; i < length; i++) {
    const left = a.prerelease[i]
    const right = b.prerelease[i]
    if (left === undefined) return -1
    if (right === undefined) return 1
    const result = compareIdentifiers(left, right)
    if (result !== 0) return result
  }
  return 0
}

/** True if `candidate` is a newer version than `current` (false if either is invalid). */
export function isNewerVersion(candidate: string, current: string): boolean {
  const a = parseSemver(candidate)
  const b = parseSemver(current)
  return a !== null && b !== null && compareSemver(a, b) > 0
}

/** "v1.2.3" → "1.2.3" (normalised core and pre-release, no build metadata); null if invalid. */
export function normalizeVersion(text: string): string | null {
  const parsed = parseSemver(text)
  if (!parsed) return null
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`
  return parsed.prerelease.length > 0 ? `${core}-${parsed.prerelease.join('.')}` : core
}
