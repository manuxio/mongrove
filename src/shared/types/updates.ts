/**
 * Update check (features/update-check.md): Mongrove asks GitHub Releases for the latest
 * version and tells the user; it never downloads or installs anything itself. Desktop only.
 */

import { PROJECT_REPOSITORY } from '../project'

/** The public repository whose releases are checked. */
export const UPDATE_REPOSITORY = PROJECT_REPOSITORY

/** Minimum time between two automatic checks (at most once a day). */
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * - `idle`: no check yet in this session;
 * - `checking`: a request is in flight;
 * - `upToDate`: the latest release is not newer than this version;
 * - `available`: a newer release exists (`release`);
 * - `failed`: the check did not complete (`failure`); never shown as an error dialog.
 */
export type UpdateState = 'idle' | 'checking' | 'upToDate' | 'available' | 'failed'

/** Why a check failed: no network (offline, proxy, timeout) or an unexpected answer. */
export type UpdateFailure = 'network' | 'response'

export interface UpdateRelease {
  /** Semantic version without the leading "v", e.g. "0.4.0". */
  version: string
  /** Release title as published (not translated). */
  name: string
  /** Release notes as published (Markdown source, shown as plain text). */
  notes: string
  /** ISO date of publication, or null. */
  publishedAt: string | null
  /**
   * The release page on GitHub. Like `asset.url`, checked by main to be an https URL of the
   * Mongrove repository; links open in the system browser.
   */
  pageUrl: string
  /** The installer for this system and architecture, or null (the release page is used). */
  asset: { name: string; url: string } | null
}

export interface UpdateStatus {
  state: UpdateState
  /** This app's version. */
  currentVersion: string
  /** Epoch ms of the last completed check (any outcome), or null. */
  lastCheckAt: number | null
  /**
   * The newer release found by the last successful check (kept when a later check fails), or
   * null. The status bar shows a notice while it is set and not skipped.
   */
  release: UpdateRelease | null
  /** The user chose "Skip this version" for `release`: no notice in the status bar. */
  skipped: boolean
  failure: UpdateFailure | null
  /**
   * An administrator disabled the update check for the machine (environment variable,
   * Windows policy or `policy.json`): no check runs, automatic or manual.
   */
  disabledByPolicy: boolean
}

export interface UpdateSkipRequest {
  version: string
}
