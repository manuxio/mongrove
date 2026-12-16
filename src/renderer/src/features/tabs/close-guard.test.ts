import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGuardStore } from '../documents/guard'
import { requestCloseTabs } from './close-guard'
import { useTabsStore } from './store'
import type { QueryTab, ShellTab, Tab } from './types'

const pending = new Set<string>()
vi.mock('../documents/store', async (importOriginal) => {
  const original = await importOriginal<typeof import('../documents/store')>()
  return { ...original, hasPendingChanges: (id: string) => pending.has(id) }
})

const closeShellSession = vi.fn<(id: string) => void>()
vi.mock('../shell/session', () => ({
  closeShellSession: (id: string): void => closeShellSession(id)
}))

const q = (id: string, database = 'db1'): QueryTab => ({
  id,
  kind: 'query',
  connectionId: 'c1',
  database,
  collection: id,
  readOnly: false
})
const shell: ShellTab = {
  id: 's',
  kind: 'shell',
  connectionId: 'c1',
  database: 'db2',
  readOnly: false
}

function setTabs(tabs: Tab[], activeTabId: string): void {
  useTabsStore.setState({ tabs, activeTabId })
}
const openIds = (): string[] => useTabsStore.getState().tabs.map((t) => t.id)

/** Answers the guard question currently shown. */
async function answer(proceed: boolean): Promise<void> {
  await vi.waitFor(() => expect(useGuardStore.getState().request).not.toBeNull())
  useGuardStore.getState().request?.resolve(proceed)
}

beforeEach(() => {
  pending.clear()
  closeShellSession.mockReset()
  useGuardStore.setState({ request: null })
})

describe('requestCloseTabs', () => {
  it('closes at once without pending changes and ends shell sessions', async () => {
    setTabs([q('a'), q('b'), shell, q('c')], 'c')
    await requestCloseTabs('b', 'others')
    expect(openIds()).toEqual(['b'])
    expect(useTabsStore.getState().activeTabId).toBe('b')
    expect(closeShellSession).toHaveBeenCalledWith('s')
  })

  it('keeps the active tab when it stays open', async () => {
    setTabs([q('a'), q('b'), q('c')], 'a')
    await requestCloseTabs('b', 'right')
    expect(openIds()).toEqual(['a', 'b'])
    expect(useTabsStore.getState().activeTabId).toBe('a')
  })

  it('asks for each tab with pending changes, then closes them all', async () => {
    pending.add('a').add('c')
    setTabs([q('a'), q('b'), q('c')], 'b')
    const done = requestCloseTabs('b', 'others')
    await vi.waitFor(() => expect(useGuardStore.getState().request?.tabId).toBe('a'))
    await answer(true)
    await vi.waitFor(() => expect(useGuardStore.getState().request?.tabId).toBe('c'))
    await answer(true)
    await done
    expect(openIds()).toEqual(['b'])
    expect(useTabsStore.getState().activeTabId).toBe('b')
  })

  it('shows the dirty tab while asking and closes nothing on Cancel', async () => {
    pending.add('c')
    setTabs([q('a'), q('b'), q('c')], 'b')
    const done = requestCloseTabs('b', 'all')
    await vi.waitFor(() => expect(useGuardStore.getState().request?.tabId).toBe('c'))
    expect(useTabsStore.getState().activeTabId).toBe('c')
    await answer(false)
    await done
    expect(openIds()).toEqual(['a', 'b', 'c'])
    expect(closeShellSession).not.toHaveBeenCalled()
  })

  it('does nothing when the action closes nothing', async () => {
    setTabs([q('a')], 'a')
    await requestCloseTabs('a', 'others')
    expect(openIds()).toEqual(['a'])
  })
})
