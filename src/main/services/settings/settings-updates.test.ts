import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, DEFAULT_UPDATE_SETTINGS } from '@shared/types/settings'
import { SettingsService } from './settings-service'
import { mergeSettings, sanitizeSettings, sanitizeSettingsPatch } from './settings-validation'

// The `updates` group (features/update-check.md): automatic check, skipped version, last check.

describe('updates settings group', () => {
  it('defaults: automatic check on, nothing skipped, never checked', () => {
    expect(DEFAULT_SETTINGS.updates).toEqual({
      checkAutomatically: true,
      skippedVersion: null,
      lastCheckAt: null
    })
    // Files written before the group existed load with the defaults.
    expect(sanitizeSettings({ theme: 'dark' }).updates).toEqual(DEFAULT_UPDATE_SETTINGS)
  })

  it('keeps valid fields and drops invalid ones field by field', () => {
    expect(
      sanitizeSettings({
        updates: { checkAutomatically: false, skippedVersion: '0.4.0', lastCheckAt: 1700000000000 }
      }).updates
    ).toEqual({ checkAutomatically: false, skippedVersion: '0.4.0', lastCheckAt: 1700000000000 })
    expect(
      sanitizeSettings({
        updates: { checkAutomatically: 'no', skippedVersion: 'latest', lastCheckAt: -5, extra: 1 }
      }).updates
    ).toEqual(DEFAULT_UPDATE_SETTINGS)
  })

  it.each([
    [{ skippedVersion: 'x'.repeat(65) }],
    [{ skippedVersion: 4 }],
    [{ lastCheckAt: 1.5 }],
    [{ lastCheckAt: Number.MAX_SAFE_INTEGER + 2 }],
    [{ lastCheckAt: '1700000000000' }],
    [{ checkAutomatically: null }]
  ])('rejects %j in a patch', (updates) => {
    expect(sanitizeSettingsPatch({ updates })).toEqual({})
  })

  it('merges a patch into the group without touching the other fields', () => {
    const current = sanitizeSettings({ updates: { skippedVersion: '0.4.0' } })
    const patch = sanitizeSettingsPatch({ updates: { lastCheckAt: 5 } })
    expect(patch).toEqual({ updates: { lastCheckAt: 5 } })
    expect(mergeSettings(current, patch ?? {}).updates).toEqual({
      checkAutomatically: true,
      skippedVersion: '0.4.0',
      lastCheckAt: 5
    })
    // null clears the skipped version.
    expect(sanitizeSettingsPatch({ updates: { skippedVersion: null } })).toEqual({
      updates: { skippedVersion: null }
    })
  })

  describe('SettingsService', () => {
    let dir: string
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'mongrove-settings-updates-'))
    })
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    })

    it('persists the group and reloads it', async () => {
      const service = new SettingsService(dir)
      await service.load()
      await service.set({ updates: { checkAutomatically: false } })
      await service.set({ updates: { lastCheckAt: 42 } })
      const reloaded = new SettingsService(dir)
      expect((await reloaded.load()).updates).toEqual({
        checkAutomatically: false,
        skippedVersion: null,
        lastCheckAt: 42
      })
    })
  })
})
