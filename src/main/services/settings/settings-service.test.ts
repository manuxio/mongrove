import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ACCENT_IDS,
  DEFAULT_QUERY_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_WORKSPACE_COLOR_SETTINGS,
  PAGE_SIZES,
  QUERY_TIMEOUTS_MS,
  RESTORE_TABS_MODES,
  UI_SCALES,
  WORKSPACE_COLOR_STYLES
} from '@shared/types/settings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SETTINGS_FILE, SettingsService } from './settings-service'
import { sanitizeSettings, sanitizeSettingsPatch } from './settings-validation'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mongrove-settings-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

async function readSettingsFile(): Promise<unknown> {
  return JSON.parse(await readFile(join(dir, SETTINGS_FILE), 'utf8')) as unknown
}

describe('sanitizeSettings', () => {
  it('returns defaults for non-objects', () => {
    for (const raw of [undefined, null, 42, 'x', [], [1]]) {
      expect(sanitizeSettings(raw)).toEqual(DEFAULT_SETTINGS)
    }
  })

  it('keeps valid fields and replaces invalid ones with defaults', () => {
    expect(sanitizeSettings({ language: 'it', theme: 'purple', extra: 1 })).toEqual({
      ...DEFAULT_SETTINGS,
      language: 'it',
      theme: DEFAULT_SETTINGS.theme
    })
    expect(sanitizeSettings({ language: 'xx', theme: 'dark' })).toEqual({
      ...DEFAULT_SETTINGS,
      language: DEFAULT_SETTINGS.language,
      theme: 'dark'
    })
  })

  it('accepts every supported value', () => {
    for (const language of ['system', 'en', 'it']) {
      expect(sanitizeSettings({ language }).language).toBe(language)
    }
    for (const theme of ['system', 'light', 'dark']) {
      expect(sanitizeSettings({ theme }).theme).toBe(theme)
    }
  })
})

describe('sanitizeSettings: newer fields', () => {
  it('accepts every accent, text size and query value', () => {
    for (const accent of ACCENT_IDS) expect(sanitizeSettings({ accent }).accent).toBe(accent)
    for (const uiScale of UI_SCALES) expect(sanitizeSettings({ uiScale }).uiScale).toBe(uiScale)
    for (const pageSize of PAGE_SIZES) {
      expect(sanitizeSettings({ query: { pageSize } }).query.pageSize).toBe(pageSize)
    }
    for (const ms of QUERY_TIMEOUTS_MS) {
      expect(sanitizeSettings({ query: { defaultTimeoutMs: ms } }).query.defaultTimeoutMs).toBe(ms)
    }
    for (const mode of RESTORE_TABS_MODES) {
      expect(sanitizeSettings({ reconnect: { restoreTabs: mode } }).reconnect.restoreTabs).toBe(
        mode
      )
    }
  })

  it('replaces each invalid nested field with its own default', () => {
    expect(
      sanitizeSettings({
        accent: 'chartreuse',
        uiScale: 'huge',
        query: {
          defaultView: 'json',
          pageSize: 25,
          defaultTimeoutMs: 1234,
          countInBackground: false
        },
        reconnect: { restoreTabs: 'sometimes' }
      })
    ).toEqual({
      ...DEFAULT_SETTINGS,
      query: { ...DEFAULT_QUERY_SETTINGS, countInBackground: false }
    })
    expect(sanitizeSettings({ query: 'table', reconnect: [1] })).toEqual(DEFAULT_SETTINGS)
    expect(sanitizeSettings({ query: { pageSize: '50' } }).query.pageSize).toBe(50)
    expect(sanitizeSettings({ query: { defaultTimeoutMs: -1 } }).query.defaultTimeoutMs).toBe(
      DEFAULT_QUERY_SETTINGS.defaultTimeoutMs
    )
  })

  it('does not share nested objects with DEFAULT_SETTINGS', () => {
    const settings = sanitizeSettings({})
    expect(settings.query).not.toBe(DEFAULT_SETTINGS.query)
    expect(settings.reconnect).not.toBe(DEFAULT_SETTINGS.reconnect)
    expect(settings.workspaceColor).not.toBe(DEFAULT_SETTINGS.workspaceColor)
  })
})

describe('sanitizeSettings: workspaceColor', () => {
  it('defaults to a line at 12%', () => {
    expect(DEFAULT_SETTINGS.workspaceColor).toEqual({ style: 'line', strength: 12 })
    expect(sanitizeSettings({}).workspaceColor).toEqual(DEFAULT_WORKSPACE_COLOR_SETTINGS)
  })

  it('accepts every style and whole strengths from 0 to 40', () => {
    for (const style of WORKSPACE_COLOR_STYLES) {
      expect(sanitizeSettings({ workspaceColor: { style } }).workspaceColor.style).toBe(style)
    }
    for (const strength of [0, 1, 24, 40]) {
      expect(sanitizeSettings({ workspaceColor: { strength } }).workspaceColor.strength).toBe(
        strength
      )
    }
  })

  it('replaces each invalid field with its own default', () => {
    for (const strength of [-2, 41, 12.5, '12', null, Number.NaN]) {
      expect(
        sanitizeSettings({ workspaceColor: { style: 'tint', strength } }).workspaceColor
      ).toEqual({ style: 'tint', strength: DEFAULT_WORKSPACE_COLOR_SETTINGS.strength })
    }
    expect(sanitizeSettings({ workspaceColor: { style: 'glow', strength: 20 } })).toEqual({
      ...DEFAULT_SETTINGS,
      workspaceColor: { style: DEFAULT_WORKSPACE_COLOR_SETTINGS.style, strength: 20 }
    })
    expect(sanitizeSettings({ workspaceColor: 'tint' }).workspaceColor).toEqual(
      DEFAULT_WORKSPACE_COLOR_SETTINGS
    )
  })
})

describe('sanitizeSettingsPatch', () => {
  it('keeps valid nested fields only and drops empty groups', () => {
    expect(
      sanitizeSettingsPatch({
        accent: 'blue',
        query: { pageSize: 100, defaultView: 'grid', extra: 1 },
        reconnect: { restoreTabs: 'x' }
      })
    ).toEqual({ accent: 'blue', query: { pageSize: 100 } })
    expect(sanitizeSettingsPatch({ query: null, reconnect: { restoreTabs: 'never' } })).toEqual({
      reconnect: { restoreTabs: 'never' }
    })
    expect(
      sanitizeSettingsPatch({ workspaceColor: { style: 'border', strength: 99, extra: true } })
    ).toEqual({ workspaceColor: { style: 'border' } })
    expect(sanitizeSettingsPatch({ workspaceColor: { strength: 'x' } })).toEqual({})
  })

  it('rejects non-plain objects', () => {
    for (const raw of [undefined, null, 1, 'x', [], new Date(), new Map()]) {
      expect(sanitizeSettingsPatch(raw)).toBeNull()
    }
  })

  it('keeps only valid known fields', () => {
    expect(sanitizeSettingsPatch({ theme: 'light', language: 42, foo: 'bar' })).toEqual({
      theme: 'light'
    })
    expect(sanitizeSettingsPatch({})).toEqual({})
  })

  it('accepts null-prototype objects but not objects with a custom prototype', () => {
    const bare = Object.assign(Object.create(null) as object, { theme: 'dark' })
    expect(sanitizeSettingsPatch(bare)).toEqual({ theme: 'dark' })
    const inherited = Object.create({ theme: 'dark' }) as object
    expect(sanitizeSettingsPatch(inherited)).toBeNull()
  })
})

describe('SettingsService', () => {
  it('loads a file written before the newer fields existed', async () => {
    await writeFile(join(dir, SETTINGS_FILE), JSON.stringify({ language: 'it', theme: 'dark' }))
    const service = new SettingsService(dir)
    expect(await service.load()).toEqual({ ...DEFAULT_SETTINGS, language: 'it', theme: 'dark' })
  })

  it('merges nested groups field by field', async () => {
    const service = new SettingsService(dir)
    await service.load()
    await service.set({ query: { pageSize: 200 } })
    await service.set({ query: { countInBackground: false, defaultView: 'oops' } })
    await service.set({ reconnect: { restoreTabs: 'always' }, accent: 'pink', uiScale: 'large' })
    const expected = {
      ...DEFAULT_SETTINGS,
      accent: 'pink',
      uiScale: 'large',
      query: { ...DEFAULT_QUERY_SETTINGS, pageSize: 200, countInBackground: false },
      reconnect: { restoreTabs: 'always' }
    }
    expect(service.get()).toEqual(expected)
    expect(await readSettingsFile()).toEqual(expected)
  })

  it('merges workspaceColor field by field', async () => {
    const service = new SettingsService(dir)
    await service.load()
    await service.set({ workspaceColor: { style: 'tint' } })
    await service.set({ workspaceColor: { strength: 24 } })
    expect(service.get().workspaceColor).toEqual({ style: 'tint', strength: 24 })
    expect(await readSettingsFile()).toMatchObject({
      workspaceColor: { style: 'tint', strength: 24 }
    })
  })

  it('does not notify when a nested patch changes nothing', async () => {
    const service = new SettingsService(dir)
    await service.load()
    const listener = vi.fn()
    service.onChange(listener)
    await service.set({ query: { pageSize: DEFAULT_QUERY_SETTINGS.pageSize } })
    expect(listener).not.toHaveBeenCalled()
    await service.set({ query: { pageSize: 10 } })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('starts with defaults when there is no file', async () => {
    const service = new SettingsService(dir)
    expect(await service.load()).toEqual(DEFAULT_SETTINGS)
  })

  it('loads and sanitises the file on disk', async () => {
    await writeFile(
      join(dir, SETTINGS_FILE),
      JSON.stringify({ language: 'it', theme: 'neon', old: true })
    )
    const service = new SettingsService(dir)
    expect(await service.load()).toEqual({
      ...DEFAULT_SETTINGS,
      language: 'it',
      theme: DEFAULT_SETTINGS.theme
    })
  })

  it('falls back to defaults for a corrupted file', async () => {
    await writeFile(join(dir, SETTINGS_FILE), '{{{')
    const service = new SettingsService(dir)
    expect(await service.load()).toEqual(DEFAULT_SETTINGS)
  })

  it('merges, persists and returns the patch result', async () => {
    const service = new SettingsService(dir)
    await service.load()
    expect(await service.set({ theme: 'dark' })).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' })
    const expected = { ...DEFAULT_SETTINGS, language: 'it', theme: 'dark' }
    expect(await service.set({ language: 'it' })).toEqual(expected)
    expect(await readSettingsFile()).toEqual(expected)

    const reloaded = new SettingsService(dir)
    expect(await reloaded.load()).toEqual(expected)
  })

  it('ignores invalid fields in a patch', async () => {
    const service = new SettingsService(dir)
    await service.load()
    await service.set({ theme: 'light' })
    expect(await service.set({ theme: 'nope', language: 'en' })).toEqual({
      ...DEFAULT_SETTINGS,
      language: 'en',
      theme: 'light'
    })
  })

  it('throws on non-object patches', async () => {
    const service = new SettingsService(dir)
    await service.load()
    await expect(service.set(null)).rejects.toBeInstanceOf(TypeError)
    await expect(service.set(['theme'])).rejects.toBeInstanceOf(TypeError)
  })

  it('notifies listeners only on real changes', async () => {
    const service = new SettingsService(dir)
    await service.load()
    const listener = vi.fn()
    const unsubscribe = service.onChange(listener)

    await service.set({ theme: 'dark' })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenLastCalledWith({ ...DEFAULT_SETTINGS, theme: 'dark' })

    await service.set({ theme: 'dark' }) // no change
    await service.set({ foo: 1 }) // nothing valid
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    await service.set({ theme: 'light' })
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('a throwing listener does not break other listeners', async () => {
    const service = new SettingsService(dir)
    await service.load()
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const good = vi.fn()
    service.onChange(() => {
      throw new Error('boom')
    })
    service.onChange(good)
    await expect(service.set({ theme: 'dark' })).resolves.toMatchObject({ theme: 'dark' })
    expect(good).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })

  it('applies concurrent patches without losing any', async () => {
    const service = new SettingsService(dir)
    await service.load()
    await Promise.all([service.set({ theme: 'dark' }), service.set({ language: 'it' })])
    const expected = { ...DEFAULT_SETTINGS, language: 'it', theme: 'dark' }
    expect(service.get()).toEqual(expected)
    expect(await readSettingsFile()).toEqual(expected)
  })

  it('returns copies, so callers cannot mutate the state', async () => {
    const service = new SettingsService(dir)
    await service.load()
    const settings = service.get()
    settings.theme = 'dark'
    settings.query.pageSize = 1000
    settings.reconnect.restoreTabs = 'never'
    expect(service.get()).toEqual(DEFAULT_SETTINGS)
  })
})
