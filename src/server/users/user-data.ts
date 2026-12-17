import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { WindowBounds, WindowSession } from '@shared/types/session'
import type { DocumentLocation } from '../../main/storage/json-store'
import { HISTORY_FILE, HistoryService } from '../../main/services/history/history-service'
import { LIBRARY_FILE, LibraryService } from '../../main/services/library/library-service'
import { SESSION_FILE, SessionService } from '../../main/services/session/session-service'
import { SETTINGS_FILE, SettingsService } from '../../main/services/settings/settings-service'
import type { DocumentBackend } from '../state/document-backend'

export const USERS_DIR = 'users'
/** Windows (browser tabs) of a user without a live socket that are kept for a reload. */
export const MAX_DETACHED_WINDOWS = 5

/** Browser tabs have no window geometry: a placeholder keeps the session file's shape. */
const BROWSER_BOUNDS: WindowBounds = { x: 0, y: 0, width: 1280, height: 800, maximized: false }

/** Folder of a user's data: `users/<sha256(sub)>`, so any `sub` is a safe folder name. */
export function userDirName(sub: string): string {
  return createHash('sha256').update(sub, 'utf8').digest('hex')
}

/**
 * One user's data (features/server-mode.md, "Per-user state"): settings, the session of each
 * browser tab ("window"), recent tabs, query history and saved queries, in
 * `users/<sha256(sub)>/`.
 *
 * Browser tabs are the server's windows. A tab is identified by a key it keeps across
 * reloads (sessionStorage); a reloading tab gets its window back. A new tab takes over the
 * most recently detached window (or one saved before a restart), as the desktop app
 * restores windows on start.
 */
export class UserData {
  readonly settings: SettingsService
  readonly sessions: SessionService
  readonly history: HistoryService
  readonly library: LibraryService
  /** Window key → window id. */
  private readonly byKey = new Map<string, number>()
  /** Windows with a live socket → number of sockets. */
  private readonly live = new Map<number, number>()
  /** Detached windows, oldest first. */
  private detached: number[] = []
  /** Placeholder ids of windows saved before a restart, not yet taken by a tab. */
  private saved: number[] = []

  constructor(
    readonly sub: string,
    dir: DocumentLocation,
    private readonly nextWindowId: () => number,
    options: { sessionWriteDelayMs?: number } = {}
  ) {
    this.settings = new SettingsService(dir)
    this.sessions = new SessionService(
      dir,
      options.sessionWriteDelayMs === undefined ? {} : { writeDelayMs: options.sessionWriteDelayMs }
    )
    this.history = new HistoryService(dir, {
      limit: () => this.settings.get().query.historyLimit
    })
    this.library = new LibraryService(dir)
    // A lower history limit in the user's settings trims their history at once.
    this.settings.onChange(() => this.history.applyLimit())
  }

  async load(): Promise<void> {
    await Promise.all([
      this.settings.load(),
      this.sessions.load(),
      this.history.load(),
      this.library.load()
    ])
    const count = this.sessions.snapshot().windows.length
    // SessionService keeps loaded windows under the placeholder ids -1, -2, …
    this.saved = Array.from({ length: count }, (_, index) => -(index + 1))
  }

  /**
   * Reads one of the user's documents again after another replica changed it (settings,
   * history, saved queries). The window layout is only written by the replica holding the
   * tab, so it is not reloaded.
   */
  async reloadDocument(name: string): Promise<void> {
    switch (name) {
      case SETTINGS_FILE:
        return this.settings.reload()
      case HISTORY_FILE:
        await this.history.flush()
        return this.history.load()
      case LIBRARY_FILE:
        await this.library.flush()
        return this.library.load()
    }
  }

  /** Gives a browser tab its window: its own one after a reload, or a restored/new one. */
  attach(windowKey: string | null): number {
    const known = windowKey === null ? undefined : this.byKey.get(windowKey)
    if (known !== undefined && this.sessions.has(known) && !this.live.has(known)) {
      this.markLive(known)
      return known
    }
    let windowId: number
    const reused = this.detached.pop()
    if (reused !== undefined) {
      windowId = reused
      for (const [key, id] of this.byKey) if (id === reused) this.byKey.delete(key)
    } else {
      windowId = this.nextWindowId()
      let session: WindowSession | null = null
      const placeholder = this.saved.shift()
      if (placeholder !== undefined) {
        session = this.sessions.getSession(placeholder)
        this.sessions.remove(placeholder)
      }
      this.sessions.track(windowId, BROWSER_BOUNDS, session)
    }
    // A duplicated browser tab shares its key with the original: keep the original's mapping.
    if (windowKey !== null && (known === undefined || !this.live.has(known))) {
      this.byKey.set(windowKey, windowId)
    }
    this.markLive(windowId)
    return windowId
  }

  /** The socket of a window closed: keep the window for a reload, within a small cap. */
  detach(windowId: number): void {
    const count = this.live.get(windowId)
    if (count === undefined) return
    if (count > 1) {
      this.live.set(windowId, count - 1)
      return
    }
    this.live.delete(windowId)
    this.detached.push(windowId)
    while (this.detached.length > MAX_DETACHED_WINDOWS) {
      const oldest = this.detached.shift()
      if (oldest === undefined) break
      this.sessions.remove(oldest)
      for (const [key, id] of this.byKey) if (id === oldest) this.byKey.delete(key)
    }
  }

  isLive(windowId: number): boolean {
    return this.live.has(windowId)
  }

  private markLive(windowId: number): void {
    this.detached = this.detached.filter((id) => id !== windowId)
    this.live.set(windowId, (this.live.get(windowId) ?? 0) + 1)
  }
}

/** Loads each user's data once and keeps it in memory. */
export class UserDataRegistry {
  private readonly users = new Map<string, Promise<UserData>>()
  private windowCounter = 0

  constructor(
    private readonly dataDir: string,
    private readonly options: {
      sessionWriteDelayMs?: number
      /** Called once per user after their data is loaded (wire events here). */
      onLoad?: (data: UserData) => void
      /** The shared state database (several replicas); absent = the data folder. */
      documents?: DocumentBackend
    } = {}
  ) {}

  /** Where a user's documents are. */
  private locationOf(sub: string): DocumentLocation {
    const dirName = userDirName(sub)
    const documents = this.options.documents
    if (!documents) return join(this.dataDir, USERS_DIR, dirName)
    // Written in the background by the replica holding the tab: last writer wins.
    return documents.scope(`${USERS_DIR}/${dirName}`, {
      lastWriterWins: [SESSION_FILE, HISTORY_FILE]
    })
  }

  /** True when the user of folder `dirName` is loaded (or loading) here. */
  isLoaded(dirName: string): boolean {
    for (const sub of this.users.keys()) if (userDirName(sub) === dirName) return true
    return false
  }

  /**
   * Another replica changed `users/<dir>/<name>`: reloads it if that user is loaded here.
   * Returns false if the user is not loaded.
   */
  async reloadDocument(dirName: string, name: string): Promise<boolean> {
    for (const data of await this.loaded()) {
      if (userDirName(data.sub) === dirName) {
        await data.reloadDocument(name)
        return true
      }
    }
    return false
  }

  get(sub: string): Promise<UserData> {
    let pending = this.users.get(sub)
    if (!pending) {
      const data = new UserData(
        sub,
        this.locationOf(sub),
        () => ++this.windowCounter,
        this.options.sessionWriteDelayMs === undefined
          ? {}
          : { sessionWriteDelayMs: this.options.sessionWriteDelayMs }
      )
      pending = data.load().then(() => {
        this.options.onLoad?.(data)
        return data
      })
      pending.catch(() => this.users.delete(sub))
      this.users.set(sub, pending)
    }
    return pending
  }

  /** Users already loaded (synchronously available). */
  async loaded(): Promise<UserData[]> {
    const settled = await Promise.allSettled(this.users.values())
    return settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  }

  /** Writes every pending session change (shutdown). */
  async flush(): Promise<void> {
    for (const data of await this.loaded()) {
      data.sessions.freeze()
      await data.sessions.flush()
      await Promise.all([data.history.flush(), data.library.flush()])
    }
  }
}
