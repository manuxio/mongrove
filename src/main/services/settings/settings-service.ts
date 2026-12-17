import { DEFAULT_SETTINGS, type Settings, type SettingsPatch } from '@shared/types/settings'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'
import {
  cloneSettings,
  mergeSettings,
  sanitizeSettings,
  sanitizeSettingsPatch,
  settingsEqual
} from './settings-validation'

export const SETTINGS_FILE = 'settings.json'

export type SettingsListener = (settings: Settings) => void

/**
 * Owns the user settings, persisted in `<dir>/settings.json`.
 *
 * Call `load()` once at startup before reading. Values are always validated: whatever is on
 * disk or arrives in a patch, `get()` returns a complete, valid `Settings` object.
 */
export class SettingsService {
  private readonly store: DocumentStore
  private current: Settings = cloneSettings(DEFAULT_SETTINGS)
  private readonly listeners = new Set<SettingsListener>()
  /** Serialises `set` calls so concurrent patches never overwrite each other. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(dir: DocumentLocation) {
    this.store = documentStoreOf(dir)
  }

  /** Reads the file from disk (missing or corrupted file → defaults). */
  async load(): Promise<Settings> {
    this.current = sanitizeSettings(await this.store.read(SETTINGS_FILE, {}))
    return this.get()
  }

  /**
   * Reads the file again and notifies listeners if the settings changed (server mode:
   * another replica changed them). Waits for pending writes first.
   */
  reload(): Promise<void> {
    const result = this.queue
      .catch(() => undefined)
      .then(async () => {
        const next = sanitizeSettings(await this.store.read(SETTINGS_FILE, {}))
        if (settingsEqual(next, this.current)) return
        this.current = next
        this.emit()
      })
    this.queue = result
    return result
  }

  get(): Settings {
    return cloneSettings(this.current)
  }

  /**
   * Merges the valid fields of `patch` into the current settings (nested groups such as
   * `query` field by field), persists them and notifies listeners if something changed.
   * Invalid fields are ignored. Returns the resulting settings.
   * Throws `TypeError` if `patch` is not a plain object.
   */
  set(patch: unknown): Promise<Settings> {
    const valid = sanitizeSettingsPatch(patch)
    if (valid === null) {
      return Promise.reject(new TypeError('Settings patch must be a plain object'))
    }
    const result = this.queue.catch(() => undefined).then(() => this.apply(valid))
    this.queue = result
    return result
  }

  private async apply(valid: SettingsPatch): Promise<Settings> {
    const next = mergeSettings(this.current, valid)
    if (settingsEqual(next, this.current)) return this.get()
    await this.store.write(SETTINGS_FILE, next)
    this.current = next
    this.emit()
    return this.get()
  }

  /** Registers a change listener; returns a function that removes it. */
  onChange(listener: SettingsListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.get())
      } catch (error) {
        // A failing listener must not break the others or the caller.
        console.error('[settings] change listener failed', error)
      }
    }
  }
}
