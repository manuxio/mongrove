import { describe, expect, it } from 'vitest'
import { IpcRequestError } from './errors'
import { validateSettingsPatch } from './settings'

describe('validateSettingsPatch (nested groups)', () => {
  it('keeps the valid fields of query, reconnect and workspaceColor', () => {
    expect(
      validateSettingsPatch({
        uiScale: 'small',
        query: { defaultTimeoutMs: 0, pageSize: 7 },
        reconnect: { restoreTabs: 'never' },
        workspaceColor: { style: 'tint', strength: 50 }
      })
    ).toEqual({
      uiScale: 'small',
      query: { defaultTimeoutMs: 0 },
      reconnect: { restoreTabs: 'never' },
      workspaceColor: { style: 'tint' }
    })
  })

  it('still rejects non-objects', () => {
    expect(() => validateSettingsPatch('large')).toThrow(IpcRequestError)
  })
})
