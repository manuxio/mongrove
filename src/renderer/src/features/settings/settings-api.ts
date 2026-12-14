import type { AppInfo, Settings } from '@shared/types/settings'

/** The part of the preload API (`window.api`) used by settings and i18n. */
export interface SettingsBridge {
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
    onChanged(callback: (settings: Settings) => void): () => void
  }
  app: {
    getInfo(): Promise<AppInfo>
  }
}

/**
 * Typed view of `window.api` limited to the members above. The cast keeps this module
 * independent of the full preload type declaration; the shapes must stay compatible.
 */
export function settingsBridge(): SettingsBridge {
  return (window as unknown as { api: SettingsBridge }).api
}
