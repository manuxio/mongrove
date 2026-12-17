import type {
  RecentConnectionTabs,
  TabSnapshot,
  WindowBounds,
  WindowSession
} from '@shared/types/session'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'
import {
  capRecentTabs,
  emptySession,
  jsonByteSize,
  MAX_RECENT_TABS_PER_CONNECTION,
  MAX_SAVED_WINDOWS,
  MAX_SESSION_BYTES,
  sanitizeSessionFile,
  SESSION_FILE_VERSION,
  tabIdOf,
  type SavedWindow,
  type SessionFile
} from './session-validation'

export const SESSION_FILE = 'session.json'
/** Changes are coalesced and written at most this often. */
export const SESSION_WRITE_DELAY_MS = 500

export interface SessionServiceOptions {
  writeDelayMs?: number
  log?: (message: string, error: unknown) => void
}

interface Entry {
  bounds: WindowBounds
  /** null until the window's renderer saves (a fresh window). */
  session: WindowSession | null
}

/**
 * Owns the session of every window (§22), persisted in `<dir>/session.json` as
 * `{ version: 1, windows: [{ bounds, session }], recentTabs: { [connectionId]: … } }`.
 * Recent tabs (tabs of disconnected connections) are shared by all windows.
 *
 * Windows are keyed by their BrowserWindow id. Every change schedules a write (coalesced,
 * `SESSION_WRITE_DELAY_MS`), so the file is current even after a crash; `flush()` writes
 * immediately (on quit). Electron-free, so it is unit-testable.
 */
export class SessionService {
  private readonly store: DocumentStore
  private readonly writeDelayMs: number
  private readonly log: (message: string, error: unknown) => void
  /** Insertion order = window order in the file. */
  private readonly windows = new Map<number, Entry>()
  /** Null prototype: connection ids are arbitrary strings. */
  private recentTabs = Object.create(null) as Record<string, RecentConnectionTabs>
  private timer: ReturnType<typeof setTimeout> | undefined
  private dirty = false
  /** Set when the app starts quitting: later saves are ignored (see `freeze`). */
  private frozen = false
  private lastWrite: Promise<void> = Promise.resolve()

  constructor(dir: DocumentLocation, options: SessionServiceOptions = {}) {
    this.store = documentStoreOf(dir)
    this.writeDelayMs = options.writeDelayMs ?? SESSION_WRITE_DELAY_MS
    this.log = options.log ?? ((message, error) => console.error(message, error))
  }

  /**
   * Reads the saved windows from disk (missing, corrupted or invalid file → none). They stay
   * in the session, under placeholder ids, until `restore()` hands them out.
   */
  async load(): Promise<void> {
    let file = sanitizeSessionFile(null)
    try {
      file = sanitizeSessionFile(await this.store.read(SESSION_FILE, null))
    } catch (error) {
      this.log('[session] cannot read the session file', error)
    }
    const saved = file.windows
    this.recentTabs = file.recentTabs
    this.windows.clear()
    // Negative placeholder ids never collide with BrowserWindow ids (positive).
    saved.forEach((window, index) => this.windows.set(-(index + 1), { ...window }))
  }

  /**
   * Returns the windows to reopen (saved at the last quit, or kept when the last window was
   * closed on macOS) and forgets them: the reopened windows register themselves again with
   * `track`. Call only when no window is open. Nothing is written, so a crash before the new
   * windows are tracked still leaves the previous file on disk.
   */
  restore(): SavedWindow[] {
    const saved = [...this.windows.values()].map(({ bounds, session }) => ({
      bounds: { ...bounds },
      session: session ?? emptySession()
    }))
    this.windows.clear()
    return saved
  }

  /** Registers a newly opened window with its bounds and the session it starts with. */
  track(windowId: number, bounds: WindowBounds, session: WindowSession | null): void {
    this.windows.set(windowId, { bounds: { ...bounds }, session })
    this.scheduleWrite()
  }

  has(windowId: number): boolean {
    return this.windows.has(windowId)
  }

  /** The window's last known session (null for a fresh window that never saved). */
  getSession(windowId: number): WindowSession | null {
    return this.windows.get(windowId)?.session ?? null
  }

  /**
   * Stops accepting changes from the renderers. Called when quitting starts, before the
   * connections are closed: closing them makes every window drop its tabs, and those saves
   * must not overwrite the session that will be restored.
   */
  freeze(): void {
    this.frozen = true
  }

  /** Saves the window's session (already validated). Returns false for an unknown window. */
  save(windowId: number, session: WindowSession): boolean {
    const entry = this.windows.get(windowId)
    if (!entry) return false
    if (this.frozen) return true
    entry.session = session
    this.scheduleWrite()
    return true
  }

  updateBounds(windowId: number, bounds: WindowBounds): void {
    const entry = this.windows.get(windowId)
    if (!entry || boundsEqual(entry.bounds, bounds)) return
    entry.bounds = { ...bounds }
    this.scheduleWrite()
  }

  /** Forgets a window closed by the user while others stay open (its tabs are discarded). */
  remove(windowId: number): void {
    if (this.windows.delete(windowId)) this.scheduleWrite()
  }

  /** The recent tabs of a disconnected connection (null if none). */
  getRecentTabs(connectionId: string): RecentConnectionTabs | null {
    const entry = this.recentTabs[connectionId]
    return entry ? { ...entry, tabs: [...entry.tabs] } : null
  }

  /**
   * Merges tabs (already validated) into a connection's recent tabs. Several windows may add
   * tabs for the same disconnect: tabs already present (same tab id) are not added twice,
   * the newest `MAX_RECENT_TABS_PER_CONNECTION` are kept, `closedAt` becomes `now`, and the
   * active tab is the given one, or the previous one when null.
   */
  addRecentTabs(
    connectionId: string,
    tabs: TabSnapshot[],
    activeTabId: string | null,
    now: Date = new Date()
  ): void {
    // While quitting, tabs closed by the disconnect stay in the window sessions instead.
    if (this.frozen) return
    const previous = this.recentTabs[connectionId]
    const merged = [...(previous?.tabs ?? [])]
    const ids = new Set(merged.map(tabIdOf).filter((id) => id !== null))
    for (const snapshot of tabs) {
      const id = tabIdOf(snapshot)
      if (id !== null) {
        if (ids.has(id)) continue
        ids.add(id)
      }
      merged.push(snapshot)
    }
    let kept = merged.slice(-MAX_RECENT_TABS_PER_CONNECTION)
    while (kept.length > 0 && jsonByteSize(kept) > MAX_SESSION_BYTES) kept = kept.slice(1)
    let active = activeTabId ?? previous?.activeTabId ?? null
    if (active !== null && !kept.some((snapshot) => tabIdOf(snapshot) === active)) active = null
    delete this.recentTabs[connectionId] // re-inserted last: newest
    this.recentTabs[connectionId] = { tabs: kept, activeTabId: active, closedAt: now.toISOString() }
    capRecentTabs(this.recentTabs)
    this.scheduleWrite()
  }

  clearRecentTabs(connectionId: string): void {
    if (!(connectionId in this.recentTabs)) return
    delete this.recentTabs[connectionId]
    this.scheduleWrite()
  }

  /** Drops the recent tabs of connections that no longer exist (deleted connections). */
  retainRecentTabs(connectionIds: Iterable<string>): void {
    const keep = new Set(connectionIds)
    let changed = false
    for (const connectionId of Object.keys(this.recentTabs)) {
      if (!keep.has(connectionId)) {
        delete this.recentTabs[connectionId]
        changed = true
      }
    }
    if (changed) this.scheduleWrite()
  }

  /** What would be written now (for tests and diagnostics). */
  snapshot(): SessionFile {
    return {
      version: SESSION_FILE_VERSION,
      windows: [...this.windows.values()].slice(0, MAX_SAVED_WINDOWS).map((entry) => ({
        bounds: { ...entry.bounds },
        session: entry.session ?? emptySession()
      })),
      recentTabs: { ...this.recentTabs }
    }
  }

  /** Writes pending changes now and waits for every write in progress. */
  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    if (this.dirty) this.writeNow()
    await this.lastWrite
  }

  /** Stops the write timer without writing (tests). */
  dispose(): void {
    if (this.timer !== undefined) clearTimeout(this.timer)
    this.timer = undefined
  }

  private scheduleWrite(): void {
    this.dirty = true
    // Not reset on each change: continuous changes (dragging a window) still get written.
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      this.writeNow()
    }, this.writeDelayMs)
  }

  private writeNow(): void {
    this.dirty = false
    const data = this.snapshot()
    // JsonStore serialises writes of the same file, and each write is atomic.
    this.lastWrite = this.store
      .write(SESSION_FILE, data)
      .catch((error: unknown) => this.log('[session] cannot write the session file', error))
  }
}

function boundsEqual(a: WindowBounds, b: WindowBounds): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.maximized === b.maximized
  )
}
