import { create } from 'zustand'
import type { UpdateStatus } from '@shared/types/updates'
import { isServerMode } from '@renderer/platform/mode'

interface UpdatesState {
  /** null until loaded (and always in server mode, where the check does not exist). */
  status: UpdateStatus | null
  /** The release notes dialog ("What's new"). */
  notesOpen: boolean
  /** Idempotent: loads the status and follows `updates:changed`. */
  init: () => void
  /** Settings › About › Check for updates. Failures end up in the status, never thrown. */
  check: () => Promise<void>
  /** "Skip this version". */
  skip: (version: string) => Promise<void>
  setNotesOpen: (open: boolean) => void
}

let initialised = false

/** The desktop update check (features/update-check.md): notify only, never install. */
export const useUpdatesStore = create<UpdatesState>()((set) => ({
  status: null,
  notesOpen: false,

  init() {
    if (initialised || isServerMode()) return
    initialised = true
    window.api.updates.onChanged((status) => set({ status }))
    window.api.updates.status().then(
      (status) => set({ status }),
      () => {
        initialised = false
      }
    )
  },

  async check() {
    try {
      set({ status: await window.api.updates.check() })
    } catch {
      // The status event already carries the outcome; nothing to show as an error.
    }
  },

  async skip(version) {
    try {
      set({ status: await window.api.updates.skip(version), notesOpen: false })
    } catch {
      // Keep the notice; the user can try again.
    }
  },

  setNotesOpen(open) {
    set({ notesOpen: open })
  }
}))

/** The release to show in the status bar: newer, found, and not skipped. */
export function noticeRelease(status: UpdateStatus | null): UpdateStatus['release'] {
  if (!status?.release || status.skipped) return null
  return status.release
}

/** Where "Download" goes: the installer for this system, or the release page. */
export function downloadUrl(release: NonNullable<UpdateStatus['release']>): string {
  return release.asset?.url ?? release.pageUrl
}
