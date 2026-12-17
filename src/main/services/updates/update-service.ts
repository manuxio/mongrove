import { isNewerVersion, normalizeVersion, parseSemver } from '@shared/semver'
import type { UpdateSettings } from '@shared/types/settings'
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_REPOSITORY,
  type UpdateFailure,
  type UpdateRelease,
  type UpdateState,
  type UpdateStatus
} from '@shared/types/updates'
import { chooseAsset, type LinuxPackage, type ReleaseAsset } from './asset-choice'

export const LATEST_RELEASE_URL = `https://api.github.com/repos/${UPDATE_REPOSITORY}/releases/latest`
const RELEASES_PREFIX = `https://github.com/${UPDATE_REPOSITORY}/releases/`
const DOWNLOAD_PREFIX = `${RELEASES_PREFIX}download/`

/** Release notes longer than this are cut (they are shown as plain text). */
const MAX_NOTES_LENGTH = 20_000
const MAX_NAME_LENGTH = 200
const DEFAULT_TIMEOUT_MS = 15_000
/** How often a long-running app looks whether the daily check is due. */
const DEFAULT_TICK_MS = 60 * 60 * 1000

/** The part of a fetch `Response` the service reads. */
export interface UpdateFetchResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

/** `net.fetch` in the app (system proxy); a fake in tests. */
export type UpdateFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<UpdateFetchResponse>

export interface UpdateServiceDeps {
  currentVersion: string
  platform: string
  arch: string
  /** Linux: the package format this copy was installed from (AppImage or deb). */
  linuxPackage?: LinuxPackage
  fetch: UpdateFetch
  /** The `updates` settings group (automatic check, skipped version, last check). */
  settings: {
    get(): UpdateSettings
    set(patch: Partial<UpdateSettings>): Promise<unknown>
  }
  /**
   * The administrator's machine-wide switch (`update-policy.ts`), resolved once: true = no
   * check ever runs. Checks wait for it; absent = allowed.
   */
  disabledByPolicy?: boolean | Promise<boolean>
  /** Called whenever the status changes. */
  onChange?: (status: UpdateStatus) => void
  now?: () => number
  timeoutMs?: number
}

/**
 * Asks GitHub Releases whether a newer stable version exists (features/update-check.md).
 * It only reports: nothing is downloaded or run. Automatic checks happen at most once a day
 * and only while "Check for updates automatically" is on; `check()` (the Settings button)
 * always runs, unless an administrator disabled the check for the machine (then nothing
 * runs). Failures become the `failed` state, never exceptions.
 */
export class UpdateService {
  private state: UpdateState = 'idle'
  private release: UpdateRelease | null = null
  private failure: UpdateFailure | null = null
  private inFlight: Promise<UpdateStatus> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly now: () => number
  private disabledByPolicy = false
  /** Pending while the policy is read (null when it was given as a plain value). */
  private policyKnown: Promise<void> | null = null

  constructor(private readonly deps: UpdateServiceDeps) {
    this.now = deps.now ?? Date.now
    const policy = deps.disabledByPolicy ?? false
    if (typeof policy === 'boolean') {
      this.disabledByPolicy = policy
    } else {
      this.policyKnown = policy.then(
        (disabled) => {
          if (!disabled) return
          this.disabledByPolicy = true
          this.emit()
        },
        // A policy that cannot be read is "not set".
        () => undefined
      )
    }
  }

  status(): UpdateStatus {
    const settings = this.deps.settings.get()
    return {
      state: this.state,
      currentVersion: this.deps.currentVersion,
      lastCheckAt: settings.lastCheckAt,
      release: this.release,
      skipped: this.release !== null && settings.skippedVersion === this.release.version,
      failure: this.failure,
      disabledByPolicy: this.disabledByPolicy
    }
  }

  /** Whether an automatic check should run now (setting on, last check a day ago or more). */
  isDue(): boolean {
    if (this.disabledByPolicy) return false
    const { checkAutomatically, lastCheckAt } = this.deps.settings.get()
    if (!checkAutomatically) return false
    if (lastCheckAt === null) return true
    const elapsed = this.now() - lastCheckAt
    // A clock set back in time also allows a check.
    return elapsed >= UPDATE_CHECK_INTERVAL_MS || elapsed < 0
  }

  /** The automatic check: runs only when due. */
  async checkIfDue(): Promise<UpdateStatus> {
    if (this.policyKnown) await this.policyKnown
    if (!this.isDue()) return this.status()
    return this.check()
  }

  /** Checks now (Settings › About › Check for updates). Concurrent calls share one request. */
  check(): Promise<UpdateStatus> {
    this.inFlight ??= this.runCheck().finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  /** "Skip this version": hides the status bar notice until a newer version comes out. */
  async skip(version: string): Promise<UpdateStatus> {
    const normalized = normalizeVersion(version)
    if (normalized !== null) await this.deps.settings.set({ skippedVersion: normalized })
    const status = this.status()
    this.deps.onChange?.(status)
    return status
  }

  /** Runs the due check now and then every hour. Returns a function that stops the timer. */
  start(tickMs = DEFAULT_TICK_MS): () => void {
    void this.checkIfDue()
    this.timer = setInterval(() => void this.checkIfDue(), tickMs)
    this.timer.unref?.()
    return () => this.stop()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private async runCheck(): Promise<UpdateStatus> {
    if (this.policyKnown) await this.policyKnown
    if (this.disabledByPolicy) return this.status()
    this.state = 'checking'
    this.failure = null
    this.emit()
    const outcome = await this.fetchLatest()
    if (outcome.kind === 'failed') {
      this.state = 'failed'
      this.failure = outcome.failure
    } else if (outcome.release && isNewerVersion(outcome.release.version, this.current())) {
      this.state = 'available'
      this.release = outcome.release
    } else {
      this.state = 'upToDate'
      this.release = null
    }
    try {
      await this.deps.settings.set({ lastCheckAt: this.now() })
    } catch {
      // Not remembering the time only means the next start checks again.
    }
    return this.emit()
  }

  private current(): string {
    return normalizeVersion(this.deps.currentVersion) ?? this.deps.currentVersion
  }

  private async fetchLatest(): Promise<
    { kind: 'ok'; release: UpdateRelease | null } | { kind: 'failed'; failure: UpdateFailure }
  > {
    let response: UpdateFetchResponse
    try {
      response = await this.deps.fetch(LATEST_RELEASE_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Mongrove/${this.deps.currentVersion}`,
          'X-GitHub-Api-Version': '2022-11-28'
        },
        signal: AbortSignal.timeout(this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      })
    } catch {
      // Offline, proxy refused, DNS, timeout.
      return { kind: 'failed', failure: 'network' }
    }
    // No published release yet: nothing newer.
    if (response.status === 404) return { kind: 'ok', release: null }
    if (!response.ok) return { kind: 'failed', failure: 'response' }
    let body: unknown
    try {
      body = await response.json()
    } catch {
      return { kind: 'failed', failure: 'response' }
    }
    const release = parseRelease(body, {
      platform: this.deps.platform,
      arch: this.deps.arch,
      linuxPackage: this.deps.linuxPackage
    })
    if (release === undefined) return { kind: 'failed', failure: 'response' }
    return { kind: 'ok', release }
  }

  private emit(): UpdateStatus {
    const status = this.status()
    this.deps.onChange?.(status)
    return status
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function httpsUrlWithPrefix(value: unknown, prefix: string): string | null {
  if (typeof value !== 'string' || !value.startsWith(prefix)) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.href.startsWith(prefix) ? url.href : null
  } catch {
    return null
  }
}

/**
 * Reads GitHub's "latest release" answer. Returns null for a release that is not offered
 * (draft or pre-release), undefined for an answer that does not look like a release.
 */
export function parseRelease(
  body: unknown,
  system: { platform: string; arch: string; linuxPackage?: LinuxPackage | undefined }
): UpdateRelease | null | undefined {
  if (!isRecord(body) || typeof body['tag_name'] !== 'string') return undefined
  // Only stable releases are offered (pre-releases: a later opt-in).
  if (body['draft'] === true || body['prerelease'] === true) return null
  const parsed = parseSemver(body['tag_name'])
  if (!parsed) return undefined
  if (parsed.prerelease.length > 0) return null
  const version = normalizeVersion(body['tag_name'])
  const pageUrl = httpsUrlWithPrefix(body['html_url'], RELEASES_PREFIX)
  if (version === null || pageUrl === null) return undefined
  const assets: ReleaseAsset[] = Array.isArray(body['assets'])
    ? body['assets'].flatMap((raw: unknown) => {
        if (!isRecord(raw) || typeof raw['name'] !== 'string') return []
        const url = httpsUrlWithPrefix(raw['browser_download_url'], DOWNLOAD_PREFIX)
        return url ? [{ name: raw['name'], url }] : []
      })
    : []
  const name = typeof body['name'] === 'string' && body['name'].trim() ? body['name'] : version
  const notes = typeof body['body'] === 'string' ? body['body'] : ''
  return {
    version,
    name: name.slice(0, MAX_NAME_LENGTH),
    notes: notes.slice(0, MAX_NOTES_LENGTH),
    publishedAt: typeof body['published_at'] === 'string' ? body['published_at'] : null,
    pageUrl,
    asset: chooseAsset(assets, version, system)
  }
}
