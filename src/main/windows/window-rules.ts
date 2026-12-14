/**
 * Rules deciding what happens to a window's saved session when it closes. Pure (no Electron).
 *
 * - A window closed by the user while other windows stay open is forgotten: its tabs are
 *   discarded.
 * - The last window to close, and every window closed because the app is quitting (menu,
 *   Cmd+Q, OS shutdown), is kept so it is restored at the next start.
 */
export interface ClosedWindowContext {
  /** The app is quitting (before-quit fired, or the OS session is ending). */
  quitting: boolean
  /** Windows still open after this one closed. */
  otherOpenWindows: number
}

export function keepClosedWindowInSession({
  quitting,
  otherOpenWindows
}: ClosedWindowContext): boolean {
  return quitting || otherOpenWindows === 0
}

/**
 * When no window is open (startup, or macOS after closing every window), a request for a
 * window restores the saved windows instead of opening an empty one.
 */
export function shouldRestoreSavedWindows(openWindows: number): boolean {
  return openWindows === 0
}
