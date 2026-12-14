import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TabSnapshot, WindowSession } from '@shared/types/session'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SESSION_FILE, SessionService } from './session-service'
import { MAX_RECENT_CONNECTIONS, MAX_RECENT_TABS_PER_CONNECTION } from './session-validation'

const bounds = { x: 10, y: 20, width: 1280, height: 800, maximized: false }
const session = (id: string): WindowSession => ({
  tabs: [{ tab: { id }, state: { filter: '{}' } }],
  activeTabId: id,
  connectionIds: ['c1']
})

describe('SessionService', () => {
  let dir: string
  let services: SessionService[]

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mongrove-session-'))
    services = []
  })

  afterEach(async () => {
    for (const service of services) service.dispose()
    vi.useRealTimers()
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })

  function create(writeDelayMs = 10): SessionService {
    const service = new SessionService(dir, { writeDelayMs, log: vi.fn() })
    services.push(service)
    return service
  }

  async function readFileJson(): Promise<unknown> {
    return JSON.parse(await readFile(join(dir, SESSION_FILE), 'utf8')) as unknown
  }

  it('starts empty without a file, and with a corrupted or invalid one', async () => {
    const service = create()
    await service.load()
    expect(service.restore()).toEqual([])

    await writeFile(join(dir, SESSION_FILE), '{not json')
    await service.load()
    expect(service.restore()).toEqual([])

    await writeFile(join(dir, SESSION_FILE), JSON.stringify({ version: 1, windows: 'x' }))
    await service.load()
    expect(service.restore()).toEqual([])
  })

  it('saves windows and restores them after a restart', async () => {
    const first = create()
    await first.load()
    first.track(1, bounds, null)
    first.track(2, bounds, session('b'))
    expect(first.save(1, session('a'))).toBe(true)
    first.updateBounds(2, { ...bounds, x: 300, maximized: true })
    await first.flush()

    const second = create()
    await second.load()
    expect(second.restore()).toEqual([
      { bounds, session: session('a') },
      { bounds: { ...bounds, x: 300, maximized: true }, session: session('b') }
    ])
    // Handed out once: the reopened windows track themselves again.
    expect(second.restore()).toEqual([])
  })

  it('ignores saves and recent tabs once frozen for quitting', async () => {
    const first = create()
    await first.load()
    first.track(1, bounds, null)
    first.save(1, session('kept'))
    first.freeze()
    // Closing the connections on quit empties the windows: none of it must be kept.
    expect(first.save(1, session('emptied'))).toBe(true)
    first.addRecentTabs('c1', session('emptied').tabs, null)
    await first.flush()

    const second = create()
    await second.load()
    expect(second.restore()).toEqual([{ bounds, session: session('kept') }])
    expect(second.getRecentTabs('c1')).toBeNull()
  })

  it('writes continuously, coalescing changes, without waiting for quit', async () => {
    vi.useFakeTimers()
    const service = create(500)
    await service.load()
    service.track(1, bounds, null)
    for (let x = 0; x < 20; x++) service.updateBounds(1, { ...bounds, x })
    expect(service.save(1, session('a'))).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    vi.useRealTimers()
    await service.flush()
    expect(await readFileJson()).toEqual({
      version: 1,
      windows: [{ bounds: { ...bounds, x: 19 }, session: session('a') }],
      recentTabs: {}
    })
  })

  it('forgets removed windows and ignores unknown ones', async () => {
    const service = create()
    await service.load()
    service.track(1, bounds, session('a'))
    service.track(2, bounds, session('b'))
    service.remove(1)
    expect(service.save(1, session('x'))).toBe(false)
    expect(service.getSession(1)).toBeNull()
    expect(service.getSession(2)).toEqual(session('b'))
    await service.flush()
    expect(await readFileJson()).toEqual({
      version: 1,
      windows: [{ bounds, session: session('b') }],
      recentTabs: {}
    })
  })

  it('returns null for a fresh window and an empty session for it on disk', async () => {
    const service = create()
    await service.load()
    service.track(7, bounds, null)
    expect(service.getSession(7)).toBeNull()
    await service.flush()
    expect(await readFileJson()).toEqual({
      version: 1,
      windows: [{ bounds, session: { tabs: [], activeTabId: null, connectionIds: [] } }],
      recentTabs: {}
    })
  })

  it('keeps the previous file until restored windows are tracked again', async () => {
    const first = create()
    await first.load()
    first.track(1, bounds, session('a'))
    await first.flush()

    const second = create()
    await second.load()
    const [restored] = second.restore()
    await second.flush()
    // Nothing written by restore(): a crash here would still restore the window.
    expect(await readFileJson()).toMatchObject({ windows: [{ session: session('a') }] })
    second.track(5, restored!.bounds, restored!.session)
    await second.flush()
    expect(await readFileJson()).toMatchObject({ windows: [{ session: session('a') }] })
  })

  describe('recent tabs', () => {
    const snap = (id: string): TabSnapshot => ({ tab: { id }, state: { page: 0 } })
    const t1 = new Date('2026-12-14T10:00:00.000Z')
    const t2 = new Date('2026-12-14T10:05:00.000Z')

    it('merges tabs from several windows without duplicates', async () => {
      const service = create()
      await service.load()
      expect(service.getRecentTabs('c1')).toBeNull()
      service.addRecentTabs('c1', [snap('a'), snap('b')], 'b', t1)
      service.addRecentTabs('c1', [snap('b'), snap('c'), { tab: 'no-id', state: null }], null, t2)
      expect(service.getRecentTabs('c1')).toEqual({
        tabs: [snap('a'), snap('b'), snap('c'), { tab: 'no-id', state: null }],
        activeTabId: 'b',
        closedAt: t2.toISOString()
      })
      service.addRecentTabs('c1', [], 'c', t2)
      expect(service.getRecentTabs('c1')?.activeTabId).toBe('c')
    })

    it('keeps the newest tabs per connection', async () => {
      const service = create()
      await service.load()
      const tabs = Array.from({ length: MAX_RECENT_TABS_PER_CONNECTION }, (_, i) => snap(`t${i}`))
      service.addRecentTabs('c1', tabs, 't0', t1)
      service.addRecentTabs('c1', [snap('new1'), snap('new2')], null, t2)
      const recent = service.getRecentTabs('c1')!
      expect(recent.tabs).toHaveLength(MAX_RECENT_TABS_PER_CONNECTION)
      expect(recent.tabs[0]).toEqual(snap('t2'))
      expect(recent.tabs.at(-1)).toEqual(snap('new2'))
      // The active tab was evicted.
      expect(recent.activeTabId).toBeNull()
    })

    it('evicts the oldest connections beyond the cap', async () => {
      const service = create()
      await service.load()
      for (let i = 0; i <= MAX_RECENT_CONNECTIONS; i++) {
        service.addRecentTabs(`c${i}`, [snap('a')], null, new Date(t1.getTime() + i * 1000))
      }
      expect(service.getRecentTabs('c0')).toBeNull()
      expect(service.getRecentTabs(`c${MAX_RECENT_CONNECTIONS}`)).not.toBeNull()
      expect(Object.keys(service.snapshot().recentTabs)).toHaveLength(MAX_RECENT_CONNECTIONS)
    })

    it('persists, clears and drops deleted connections', async () => {
      const first = create()
      await first.load()
      first.addRecentTabs('c1', [snap('a')], 'a', t1)
      first.addRecentTabs('c2', [snap('b')], 'b', t1)
      first.addRecentTabs('c3', [snap('c')], 'c', t1)
      first.clearRecentTabs('c2')
      first.retainRecentTabs(['c1', 'c2'])
      await first.flush()

      const second = create()
      await second.load()
      expect(second.getRecentTabs('c1')).toEqual({
        tabs: [snap('a')],
        activeTabId: 'a',
        closedAt: t1.toISOString()
      })
      expect(second.getRecentTabs('c2')).toBeNull()
      expect(second.getRecentTabs('c3')).toBeNull()
      // Recent tabs are not handed out with the windows.
      second.restore()
      expect(second.getRecentTabs('c1')).not.toBeNull()
    })
  })
})
