import { describe, expect, it } from 'vitest'
import type { TabSnapshot } from '@shared/types/session'
import { tabToJson } from '../tabs/snapshot'
import {
  dontAskAgainMode,
  MAX_RECENT_TABS,
  planRecentRestore,
  reconnectAction,
  recentTabsToRecord,
  restoreTabsMode
} from './recent-tabs'

const snap = (id: string, connectionId = 'c1'): TabSnapshot => ({
  tab: tabToJson({
    id,
    kind: 'query',
    connectionId,
    database: 'db',
    collection: id,
    readOnly: false
  }),
  state: { fields: { filter: `{n: "${id}"}` } }
})

describe('recent tabs', () => {
  it('caps the remembered tabs and keeps the active one only if kept', () => {
    const tabs = Array.from({ length: MAX_RECENT_TABS + 5 }, (_, i) => snap(`t${i}`))
    const record = recentTabsToRecord(tabs, 't1')
    expect(record.tabs).toHaveLength(MAX_RECENT_TABS)
    expect(record.activeTabId).toBe('t1')
    expect(recentTabsToRecord(tabs, `t${MAX_RECENT_TABS + 2}`).activeTabId).toBeNull()
    expect(recentTabsToRecord([snap('a')], null).activeTabId).toBeNull()
  })

  it('plans a restore from a remembered entry, validating it', () => {
    const plan = planRecentRestore('c1', {
      tabs: [snap('a'), snap('b', 'other'), { tab: 'bad' }, snap('c')],
      activeTabId: 'c',
      closedAt: '2026-01-01T00:00:00.000Z'
    })
    expect(plan.tabs.map((s) => s.tab.id)).toEqual(['a', 'c'])
    expect(plan.tabs[0]?.state).toEqual({ fields: { filter: '{n: "a"}' } })
    expect(plan.activeTabId).toBe('c')
    expect(planRecentRestore('c1', { tabs: [snap('a')], activeTabId: 'b' }).activeTabId).toBeNull()
    expect(planRecentRestore('c1', null)).toEqual({ tabs: [], activeTabId: null })
  })

  it('reads the setting, defaulting to ask', () => {
    expect(restoreTabsMode({ reconnect: { restoreTabs: 'always' } })).toBe('always')
    expect(restoreTabsMode({ reconnect: { restoreTabs: 'never' } })).toBe('never')
    expect(restoreTabsMode({ reconnect: { restoreTabs: 'bogus' } })).toBe('ask')
    expect(restoreTabsMode({})).toBe('ask')
    expect(restoreTabsMode(null)).toBe('ask')
  })

  it('decides what to do on reconnect', () => {
    expect(reconnectAction('ask', 2)).toBe('ask')
    expect(reconnectAction('always', 2)).toBe('restore')
    expect(reconnectAction('never', 2)).toBe('none')
    expect(reconnectAction('always', 0)).toBe('none')
    expect(reconnectAction('ask', 0)).toBe('none')
  })

  it('maps "don\'t ask again" to the button pressed', () => {
    expect(dontAskAgainMode(true)).toBe('always')
    expect(dontAskAgainMode(false)).toBe('never')
  })
})
