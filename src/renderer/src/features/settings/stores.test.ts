import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings, type SettingsPatch } from '@shared/types/settings'
import { useSettingsDialog } from './dialog-store'
import { useSettingsStore } from './settings-store'

describe('useSettingsDialog', () => {
  it('opens on the requested or last section and closes', () => {
    const store = useSettingsDialog.getState()
    store.open('queries')
    expect(useSettingsDialog.getState()).toMatchObject({ isOpen: true, section: 'queries' })
    useSettingsDialog.getState().close()
    useSettingsDialog.getState().open()
    expect(useSettingsDialog.getState()).toMatchObject({ isOpen: true, section: 'queries' })
    useSettingsDialog.getState().close()
    expect(useSettingsDialog.getState().isOpen).toBe(false)
  })
})

describe('useSettingsStore', () => {
  let stored: Settings = structuredClone(DEFAULT_SETTINGS)
  // Merges nested groups field by field, like SettingsService.
  const set = vi.fn((patch: SettingsPatch) => {
    stored = {
      ...stored,
      ...patch,
      query: { ...stored.query, ...patch.query },
      reconnect: { ...stored.reconnect, ...patch.reconnect },
      shell: { ...stored.shell, ...patch.shell },
      updates: { ...stored.updates, ...patch.updates }
    }
    return Promise.resolve(stored)
  })

  beforeAll(() => {
    vi.stubGlobal('window', {
      api: {
        settings: {
          get: () => Promise.resolve(stored),
          set,
          onChanged: () => () => undefined
        },
        app: { getInfo: () => Promise.reject(new Error('unused')) }
      }
    })
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('loads, then sends the patch as it is and applies it at once', async () => {
    useSettingsStore.getState().ensureLoaded()
    await vi.waitFor(() => expect(useSettingsStore.getState().settings).toEqual(DEFAULT_SETTINGS))

    useSettingsStore.getState().update({ query: { pageSize: 200 }, accent: 'blue' })
    const expectedQuery = { ...DEFAULT_SETTINGS.query, pageSize: 200 }
    expect(useSettingsStore.getState().settings).toMatchObject({
      accent: 'blue',
      query: expectedQuery
    })
    expect(set).toHaveBeenLastCalledWith({ query: { pageSize: 200 }, accent: 'blue' })
    await vi.waitFor(() => expect(stored.query.pageSize).toBe(200))
  })
})
