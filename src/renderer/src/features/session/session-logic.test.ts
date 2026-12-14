import { describe, expect, it } from 'vitest'
import { tabToJson } from '../tabs/snapshot'
import type { Tab } from '../tabs/types'
import { buildSession, planRestore } from './session-logic'

const tab = (id: string, connectionId: string): Tab => ({
  id,
  kind: 'query',
  connectionId,
  database: 'db',
  collection: id,
  readOnly: false
})
const snap = (id: string, connectionId: string, state: unknown = null): unknown => ({
  tab: tabToJson(tab(id, connectionId)),
  state
})

describe('planRestore', () => {
  it('restores nothing from an empty or invalid session', () => {
    for (const session of [null, undefined, 'x', [], {}]) {
      expect(planRestore(session, null)).toEqual({ tabs: [], activeTabId: null, connectIds: [] })
    }
  })

  it('restores the tabs, the active tab and the connections to reconnect', () => {
    const plan = planRestore(
      {
        tabs: [snap('a', 'c1', { fields: { filter: '{}' } }), snap('b', 'c2')],
        activeTabId: 'b',
        connectionIds: ['c3', 'c1']
      },
      new Set(['c1', 'c2', 'c3'])
    )
    expect(plan.tabs.map((s) => s.tab.id)).toEqual(['a', 'b'])
    expect(plan.tabs[0]?.state).toEqual({ fields: { filter: '{}' } })
    expect(plan.activeTabId).toBe('b')
    expect(plan.connectIds).toEqual(['c3', 'c1', 'c2'])
  })

  it('drops tabs and connections that no longer exist', () => {
    const plan = planRestore(
      { tabs: [snap('a', 'gone'), snap('b', 'c1')], activeTabId: 'a', connectionIds: ['gone'] },
      new Set(['c1'])
    )
    expect(plan.tabs.map((s) => s.tab.id)).toEqual(['b'])
    expect(plan.activeTabId).toBe('b')
    expect(plan.connectIds).toEqual(['c1'])
  })

  it('keeps everything when the saved connections are unknown', () => {
    const plan = planRestore({ tabs: [snap('a', 'c9')], activeTabId: null }, null)
    expect(plan.tabs).toHaveLength(1)
    expect(plan.connectIds).toEqual(['c9'])
  })

  it('drops invalid and duplicate tabs and bad connection ids', () => {
    const plan = planRestore(
      {
        tabs: [snap('a', 'c1'), { tab: { id: 'x' } }, snap('a', 'c1'), 7],
        activeTabId: 42,
        connectionIds: ['', 5, null, 'c1']
      },
      new Set(['c1'])
    )
    expect(plan.tabs.map((s) => s.tab.id)).toEqual(['a'])
    expect(plan.activeTabId).toBe('a')
    expect(plan.connectIds).toEqual(['c1'])
  })
})

describe('buildSession', () => {
  it('copies the connection ids', () => {
    const ids = ['c1']
    const session = buildSession([], null, ids)
    expect(session).toEqual({ tabs: [], activeTabId: null, connectionIds: ['c1'] })
    expect(session.connectionIds).not.toBe(ids)
  })
})
