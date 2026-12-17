import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_UPDATE_SETTINGS, type UpdateSettings } from '@shared/types/settings'
import { UPDATE_CHECK_INTERVAL_MS, type UpdateStatus } from '@shared/types/updates'
import {
  LATEST_RELEASE_URL,
  UpdateService,
  parseRelease,
  type UpdateFetch,
  type UpdateFetchResponse
} from './update-service'

const PAGE = 'https://github.com/manuxio/mongrove/releases/tag/v0.4.0'
const DOWNLOAD = 'https://github.com/manuxio/mongrove/releases/download/v0.4.0/'

function release(tag = 'v0.4.0', extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tag_name: tag,
    name: `Mongrove ${tag}`,
    body: '## What is new\n- Things',
    draft: false,
    prerelease: false,
    published_at: '2026-12-20T10:00:00Z',
    html_url: PAGE,
    assets: [
      {
        name: 'Mongrove-0.4.0-setup-x64.exe',
        browser_download_url: DOWNLOAD + 'Mongrove-0.4.0-setup-x64.exe'
      },
      {
        name: 'Mongrove-0.4.0-arm64.dmg',
        browser_download_url: DOWNLOAD + 'Mongrove-0.4.0-arm64.dmg'
      }
    ],
    ...extra
  }
}

function json(body: unknown, status = 200): UpdateFetchResponse {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) }
}

interface Harness {
  service: UpdateService
  fetch: ReturnType<typeof vi.fn<UpdateFetch>>
  settings: () => UpdateSettings
  events: UpdateStatus[]
  setNow: (ms: number) => void
}

function harness(
  respond: () => Promise<UpdateFetchResponse>,
  options: {
    current?: string
    initial?: Partial<UpdateSettings>
    platform?: string
    disabledByPolicy?: boolean | Promise<boolean>
  } = {}
): Harness {
  let stored: UpdateSettings = { ...DEFAULT_UPDATE_SETTINGS, ...options.initial }
  let now = 1_000_000_000_000
  const fetch = vi.fn<UpdateFetch>(() => respond())
  const events: UpdateStatus[] = []
  const service = new UpdateService({
    currentVersion: options.current ?? '0.3.0',
    platform: options.platform ?? 'win32',
    arch: 'x64',
    fetch,
    settings: {
      get: () => ({ ...stored }),
      set: (patch) => {
        stored = { ...stored, ...patch }
        return Promise.resolve()
      }
    },
    onChange: (status) => events.push(status),
    now: () => now,
    ...(options.disabledByPolicy === undefined
      ? {}
      : { disabledByPolicy: options.disabledByPolicy })
  })
  return { service, fetch, settings: () => stored, events, setNow: (ms) => (now = ms) }
}

describe('UpdateService.check', () => {
  it('reports a newer release with the installer for this system', async () => {
    const h = harness(() => Promise.resolve(json(release())))
    const status = await h.service.check()
    expect(status).toMatchObject({
      state: 'available',
      currentVersion: '0.3.0',
      skipped: false,
      failure: null,
      release: {
        version: '0.4.0',
        name: 'Mongrove v0.4.0',
        notes: '## What is new\n- Things',
        pageUrl: PAGE,
        asset: { name: 'Mongrove-0.4.0-setup-x64.exe' }
      }
    })
    expect(h.events.map((e) => e.state)).toEqual(['checking', 'available'])
    expect(h.settings().lastCheckAt).toBe(1_000_000_000_000)
  })

  it('sends a plain request with a generic user agent and no personal data', async () => {
    const h = harness(() => Promise.resolve(json(release())))
    await h.service.check()
    expect(h.fetch).toHaveBeenCalledTimes(1)
    const [url, init] = h.fetch.mock.calls[0]!
    expect(url).toBe(LATEST_RELEASE_URL)
    expect(url).toBe('https://api.github.com/repos/manuxio/mongrove/releases/latest')
    expect(init.headers).toEqual({
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Mongrove/0.3.0',
      'X-GitHub-Api-Version': '2022-11-28'
    })
  })

  it('is up to date when the latest release is not newer', async () => {
    const h = harness(() => Promise.resolve(json(release('v0.3.0'))))
    expect(await h.service.check()).toMatchObject({ state: 'upToDate', release: null })
    const older = harness(() => Promise.resolve(json(release('v0.2.9'))))
    expect((await older.service.check()).state).toBe('upToDate')
  })

  it('treats "no release published yet" (404) as up to date', async () => {
    const h = harness(() => Promise.resolve(json({ message: 'Not Found' }, 404)))
    expect((await h.service.check()).state).toBe('upToDate')
  })

  it('never offers drafts or pre-releases', async () => {
    const pre = harness(() => Promise.resolve(json(release('v0.5.0-beta.1'))))
    expect((await pre.service.check()).state).toBe('upToDate')
    const flagged = harness(() => Promise.resolve(json(release('v0.5.0', { prerelease: true }))))
    expect((await flagged.service.check()).state).toBe('upToDate')
  })

  it('offline or blocked by a proxy: failed state, no exception', async () => {
    const h = harness(() => Promise.reject(new TypeError('net::ERR_INTERNET_DISCONNECTED')))
    await expect(h.service.check()).resolves.toMatchObject({
      state: 'failed',
      failure: 'network',
      release: null
    })
    // The attempt counts for the once-a-day rule.
    expect(h.settings().lastCheckAt).not.toBeNull()
  })

  it('unexpected answers: failed with "response" (rate limit, bad JSON, wrong shape)', async () => {
    const limited = harness(() => Promise.resolve(json({ message: 'rate limited' }, 403)))
    expect(await limited.service.check()).toMatchObject({ state: 'failed', failure: 'response' })
    const badJson = harness(() =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('x')) })
    )
    expect((await badJson.service.check()).failure).toBe('response')
    const shape = harness(() => Promise.resolve(json([1, 2, 3])))
    expect((await shape.service.check()).failure).toBe('response')
  })

  it('a later failure keeps the release found earlier (the notice stays)', async () => {
    let online = true
    const h = harness(() =>
      online ? Promise.resolve(json(release())) : Promise.reject(new Error('offline'))
    )
    await h.service.check()
    online = false
    const status = await h.service.check()
    expect(status).toMatchObject({ state: 'failed', failure: 'network' })
    expect(status.release?.version).toBe('0.4.0')
  })

  it('shares one request between concurrent checks', async () => {
    let resolve: (value: UpdateFetchResponse) => void = () => undefined
    const h = harness(() => new Promise((r) => (resolve = r)))
    const first = h.service.check()
    const second = h.service.check()
    resolve(json(release()))
    expect(await first).toEqual(await second)
    expect(h.fetch).toHaveBeenCalledTimes(1)
  })
})

describe('skip this version', () => {
  it('hides the notice for that version only', async () => {
    const h = harness(() => Promise.resolve(json(release())))
    await h.service.check()
    const skipped = await h.service.skip('v0.4.0')
    expect(h.settings().skippedVersion).toBe('0.4.0')
    expect(skipped).toMatchObject({ state: 'available', skipped: true })
    expect(h.events.at(-1)?.skipped).toBe(true)
  })

  it('a newer version than the skipped one shows the notice again', async () => {
    let tag = 'v0.4.0'
    const h = harness(() => Promise.resolve(json(release(tag))), {
      initial: { skippedVersion: '0.4.0' }
    })
    expect((await h.service.check()).skipped).toBe(true)
    tag = 'v0.4.1'
    const status = await h.service.check()
    expect(status).toMatchObject({ state: 'available', skipped: false })
    expect(status.release?.version).toBe('0.4.1')
  })

  it('ignores invalid versions', async () => {
    const h = harness(() => Promise.resolve(json(release())))
    await h.service.skip('latest')
    expect(h.settings().skippedVersion).toBeNull()
  })
})

describe('once-a-day throttling', () => {
  it('checks automatically when never checked', async () => {
    const h = harness(() => Promise.resolve(json(release())))
    expect(h.service.isDue()).toBe(true)
    await h.service.checkIfDue()
    expect(h.fetch).toHaveBeenCalledTimes(1)
  })

  it('waits a day after the last check (any outcome)', async () => {
    const h = harness(() => Promise.reject(new Error('offline')))
    await h.service.checkIfDue()
    h.setNow(1_000_000_000_000 + UPDATE_CHECK_INTERVAL_MS - 1)
    await h.service.checkIfDue()
    expect(h.fetch).toHaveBeenCalledTimes(1)
    h.setNow(1_000_000_000_000 + UPDATE_CHECK_INTERVAL_MS)
    await h.service.checkIfDue()
    expect(h.fetch).toHaveBeenCalledTimes(2)
  })

  it('a clock set back in time allows a check', () => {
    const h = harness(() => Promise.resolve(json(release())), {
      initial: { lastCheckAt: 2_000_000_000_000 }
    })
    expect(h.service.isDue()).toBe(true)
  })

  it('never contacts the network automatically when the setting is off', async () => {
    const h = harness(() => Promise.resolve(json(release())), {
      initial: { checkAutomatically: false }
    })
    expect(h.service.isDue()).toBe(false)
    const status = await h.service.checkIfDue()
    expect(status.state).toBe('idle')
    expect(h.fetch).not.toHaveBeenCalled()
    // The Settings button still works.
    expect((await h.service.check()).state).toBe('available')
  })

  it('start() runs the due check and then ticks; stop() ends the timer', async () => {
    vi.useFakeTimers()
    try {
      const h = harness(() => Promise.resolve(json(release())))
      const stop = h.service.start(1000)
      await vi.advanceTimersByTimeAsync(0)
      expect(h.fetch).toHaveBeenCalledTimes(1)
      h.setNow(1_000_000_000_000 + UPDATE_CHECK_INTERVAL_MS)
      await vi.advanceTimersByTimeAsync(1000)
      expect(h.fetch).toHaveBeenCalledTimes(2)
      stop()
      h.setNow(1_000_000_000_000 + 3 * UPDATE_CHECK_INTERVAL_MS)
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.fetch).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('parseRelease', () => {
  const system = { platform: 'darwin', arch: 'arm64' }

  it('accepts only https links of the Mongrove repository', () => {
    expect(parseRelease(release('v0.4.0', { html_url: 'https://evil.example/x' }), system)).toBe(
      undefined
    )
    const foreignAsset = release('v0.4.0', {
      assets: [
        { name: 'Mongrove-0.4.0-arm64.dmg', browser_download_url: 'http://github.com/x.dmg' },
        {
          name: 'Mongrove-0.4.0-arm64.dmg',
          browser_download_url: 'https://github.com/someone/else/releases/download/v0.4.0/a.dmg'
        }
      ]
    })
    expect(parseRelease(foreignAsset, system)?.asset).toBeNull()
  })

  it('uses the version as name when the release has none, and cuts long notes', () => {
    const parsed = parseRelease(release('v0.4.0', { name: '', body: 'x'.repeat(50_000) }), system)
    expect(parsed?.name).toBe('0.4.0')
    expect(parsed?.notes.length).toBe(20_000)
    expect(parsed?.asset?.name).toBe('Mongrove-0.4.0-arm64.dmg')
  })

  it('rejects answers without a valid tag', () => {
    expect(parseRelease({ tag_name: 'nightly', html_url: PAGE }, system)).toBeUndefined()
    expect(parseRelease(null, system)).toBeUndefined()
  })
})

describe('UpdateService with the administrator policy', () => {
  it('never contacts the network, automatic or manual', async () => {
    const h = harness(() => Promise.resolve(json(release())), {
      disabledByPolicy: Promise.resolve(true)
    })
    expect(await h.service.check()).toMatchObject({ state: 'idle', disabledByPolicy: true })
    expect(await h.service.checkIfDue()).toMatchObject({ disabledByPolicy: true })
    expect(h.service.isDue()).toBe(false)
    expect(h.fetch).not.toHaveBeenCalled()
    expect(h.settings().lastCheckAt).toBeNull()
    // The renderer learns it as soon as the policy is known.
    expect(h.events.some((e) => e.disabledByPolicy)).toBe(true)
  })

  it('checks as usual when the policy is off or cannot be read', async () => {
    const off = harness(() => Promise.resolve(json(release())), { disabledByPolicy: false })
    expect(await off.service.check()).toMatchObject({
      state: 'available',
      disabledByPolicy: false
    })
    const unreadable = harness(() => Promise.resolve(json(release())), {
      disabledByPolicy: Promise.reject(new Error('no access'))
    })
    expect((await unreadable.service.check()).state).toBe('available')
  })
})
