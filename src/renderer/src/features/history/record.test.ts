import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { useSettingsStore } from '../settings/settings-store'
import { consumeSkipRecord, skipNextRecord } from './record'

function setRecordOpenRun(recordOpenRun: boolean): void {
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, query: { ...DEFAULT_SETTINGS.query, recordOpenRun } }
  })
}

afterEach(() => useSettingsStore.setState({ settings: undefined }))

describe('automatic run of a collection opened from the tree', () => {
  it('is not recorded by default, once', () => {
    setRecordOpenRun(false)
    skipNextRecord('tab-1')
    expect(consumeSkipRecord('tab-1')).toBe(true)
    // Only the first run is the automatic one.
    expect(consumeSkipRecord('tab-1')).toBe(false)
  })

  it('is not recorded while the settings are still loading', () => {
    skipNextRecord('tab-2')
    expect(consumeSkipRecord('tab-2')).toBe(true)
  })

  it('is recorded when the setting is on', () => {
    setRecordOpenRun(true)
    skipNextRecord('tab-3')
    expect(consumeSkipRecord('tab-3')).toBe(false)
    expect(consumeSkipRecord('tab-3')).toBe(false)
  })

  it('never skips runs of tabs not opened from the tree', () => {
    setRecordOpenRun(false)
    expect(consumeSkipRecord('tab-4')).toBe(false)
  })
})
