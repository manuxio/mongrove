import { create } from 'zustand'
import type { CurrentUser, ServerAuthMode } from '@shared/types/auth'
import type { AppInfo, AppMode } from '@shared/types/settings'

export interface AppModeState {
  mode: AppMode
  /** Signed-in user in server mode; null in the desktop app. */
  user: CurrentUser | null
  /** Server mode: how users sign in (`MONGROVE_AUTH`); absent in the desktop app. */
  authMode?: ServerAuthMode
  /** Desktop app: `process.platform` of main (`win32`, `darwin`, `linux`); absent in server mode. */
  platform?: string
}

/** Desktop app or server mode, and the signed-in user. Read once, before rendering. */
export const useAppMode = create<AppModeState>()(() => ({ mode: 'desktop', user: null }))

/** Applies `AppInfo.mode` / `user` (an older main without `mode` counts as desktop). */
export function setAppMode(
  info: Pick<AppInfo, 'mode' | 'user' | 'authMode'> & Partial<Pick<AppInfo, 'platform'>>
): void {
  const server = info.mode === 'server'
  const state: AppModeState = {
    mode: server ? 'server' : 'desktop',
    user: server ? (info.user ?? null) : null
  }
  if (server && info.authMode !== undefined) state.authMode = info.authMode
  // The server's platform says nothing about the browser's window.
  if (!server && info.platform !== undefined) state.platform = info.platform
  useAppMode.setState(state, true)
}

/** Reads the mode from `window.api.app.getInfo()`; stays desktop on failure. */
export async function loadAppMode(): Promise<void> {
  try {
    setAppMode(await window.api.app.getInfo())
  } catch {
    // Keep the desktop defaults.
  }
}

export function isServerMode(): boolean {
  return useAppMode.getState().mode === 'server'
}

export function useIsServerMode(): boolean {
  return useAppMode((state) => state.mode === 'server')
}

/** Local accounts (`MONGROVE_AUTH=local`): account page, local user management. */
export function useIsLocalAuth(): boolean {
  return useAppMode((state) => state.mode === 'server' && state.authMode === 'local')
}

export function useCurrentUser(): CurrentUser | null {
  return useAppMode((state) => state.user)
}
