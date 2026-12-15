import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { IPC, IPC_EVENTS, type InvokeChannel } from '@shared/ipc-contract'
import { IPC_ERROR_CODES, type IpcResult } from '@shared/types/ipc'
import { DEFAULT_SETTINGS, type AppInfo } from '@shared/types/settings'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsService } from '../services/settings/settings-service'
import { IpcRequestError, toIpcError } from './errors'
import {
  createInvokeListener,
  noRequest,
  plainObjectRequest,
  type InvokeEventLike,
  type IpcRegistrar
} from './handler'
import { registerIpcWith } from './register'
import { isTrustedSenderUrl, type SenderTrust } from './sender'
import { validateSettingsPatch } from './settings'

const rendererDir = join(tmpdir(), 'mongrove-app', 'out', 'renderer')
const indexUrl = pathToFileURL(join(rendererDir, 'index.html')).href
const trust: SenderTrust = { rendererDir, devServerUrl: 'http://localhost:5173' }

function eventFrom(url: string | null): InvokeEventLike {
  return { senderFrame: url === null ? null : { url } }
}

describe('isTrustedSenderUrl', () => {
  it('accepts the renderer index.html and files inside the renderer dir', () => {
    expect(isTrustedSenderUrl(indexUrl, trust)).toBe(true)
    expect(isTrustedSenderUrl(`${indexUrl}#/settings`, trust)).toBe(true)
    expect(
      isTrustedSenderUrl(pathToFileURL(join(rendererDir, 'sub', 'page.html')).href, trust)
    ).toBe(true)
  })

  it('accepts the dev server origin only when configured', () => {
    expect(isTrustedSenderUrl('http://localhost:5173/', trust)).toBe(true)
    expect(isTrustedSenderUrl('http://localhost:5173/x?y=1', trust)).toBe(true)
    expect(isTrustedSenderUrl('http://localhost:5173/', { rendererDir })).toBe(false)
    expect(isTrustedSenderUrl('http://localhost:5174/', trust)).toBe(false)
    expect(isTrustedSenderUrl('https://localhost:5173/', trust)).toBe(false)
  })

  it('rejects other origins and local files outside the renderer dir', () => {
    for (const url of [
      'https://example.com/',
      'about:blank',
      'devtools://devtools/bundled/inspector.html',
      'data:text/html,hi',
      pathToFileURL(join(rendererDir, '..', 'evil.html')).href,
      pathToFileURL(`${rendererDir}-evil${join('/', 'index.html')}`).href,
      pathToFileURL(rendererDir).href,
      'file://remote-host/share/index.html',
      'not a url',
      '',
      null,
      undefined
    ]) {
      expect(isTrustedSenderUrl(url, trust), String(url)).toBe(false)
    }
  })
})

describe('toIpcError', () => {
  it('keeps code and message of IpcRequestError', () => {
    expect(toIpcError(new IpcRequestError('errors.x', 'bad'))).toEqual({
      name: 'MongroveIpcError',
      code: 'errors.x',
      message: 'bad'
    })
  })

  it('hides details of any other error', () => {
    const error = toIpcError(new Error('password=secret at /home/user'))
    expect(error).toEqual({
      name: 'MongroveIpcError',
      code: IPC_ERROR_CODES.internal,
      message: 'Internal error'
    })
    expect(JSON.stringify(error)).not.toContain('secret')
  })
})

describe('plainObjectRequest', () => {
  it('accepts plain objects only', () => {
    expect(plainObjectRequest({ a: 1 })).toEqual({ a: 1 })
    for (const raw of [undefined, null, 1, 'x', [], new Date()]) {
      expect(() => plainObjectRequest(raw)).toThrow(IpcRequestError)
    }
  })
})

describe('validateSettingsPatch', () => {
  it('rejects non-object patches', () => {
    for (const raw of [undefined, null, 'dark', 3, ['theme']]) {
      expect(() => validateSettingsPatch(raw)).toThrow(IpcRequestError)
    }
  })

  it('drops unknown keys and invalid values', () => {
    expect(validateSettingsPatch({ theme: 'dark', language: 'xx', __proto__x: 1 })).toEqual({
      theme: 'dark'
    })
  })
})

describe('createInvokeListener', () => {
  const log = vi.fn()

  beforeEach(() => log.mockReset())

  it('returns the handler value in an ok envelope', async () => {
    const listener = createInvokeListener(
      IPC.settings.get,
      () => DEFAULT_SETTINGS,
      noRequest,
      trust,
      log
    )
    expect(await listener(eventFrom(indexUrl))).toEqual({ ok: true, value: DEFAULT_SETTINGS })
  })

  it('passes the validated request to the handler', async () => {
    const handler = vi.fn((patch: object) => ({ ...DEFAULT_SETTINGS, ...patch }))
    const listener = createInvokeListener(
      IPC.settings.set,
      handler,
      validateSettingsPatch,
      trust,
      log
    )
    const result = await listener(eventFrom(indexUrl), { theme: 'dark', bogus: true })
    expect(handler).toHaveBeenCalledWith({ theme: 'dark' }, expect.anything())
    expect(result).toEqual({ ok: true, value: { ...DEFAULT_SETTINGS, theme: 'dark' } })
  })

  it('rejects untrusted senders without running the handler', async () => {
    const handler = vi.fn(() => DEFAULT_SETTINGS)
    const listener = createInvokeListener(IPC.settings.get, handler, noRequest, trust, log)
    for (const event of [eventFrom('https://example.com/'), eventFrom(null)]) {
      const result = await listener(event)
      expect(result).toMatchObject({ ok: false, error: { code: IPC_ERROR_CODES.forbidden } })
    }
    expect(handler).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })

  it('returns invalidRequest for invalid requests', async () => {
    const handler = vi.fn(() => DEFAULT_SETTINGS)
    const listener = createInvokeListener(
      IPC.settings.set,
      handler,
      validateSettingsPatch,
      trust,
      log
    )
    const result = await listener(eventFrom(indexUrl), 'dark')
    expect(result).toMatchObject({ ok: false, error: { code: IPC_ERROR_CODES.invalidRequest } })
    expect(handler).not.toHaveBeenCalled()
  })

  it('turns unexpected errors into a safe internal error and logs them', async () => {
    const listener = createInvokeListener(
      IPC.settings.get,
      () => Promise.reject(new Error('disk full: C:\\secret')),
      noRequest,
      trust,
      log
    )
    const result = await listener(eventFrom(indexUrl))
    expect(result).toEqual({
      ok: false,
      error: { name: 'MongroveIpcError', code: IPC_ERROR_CODES.internal, message: 'Internal error' }
    })
    expect(log).toHaveBeenCalledTimes(1)
  })
})

describe('registerIpcWith', () => {
  type Listener = (event: InvokeEventLike, ...args: unknown[]) => Promise<IpcResult<unknown>>

  let dir: string
  let handlers: Map<string, Listener>
  let registrar: IpcRegistrar

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mongrove-ipc-'))
    handlers = new Map()
    registrar = {
      handle(channel, handler, validate) {
        handlers.set(channel, createInvokeListener(channel, handler, validate, trust, vi.fn()))
      }
    }
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })

  function call(channel: InvokeChannel, arg?: unknown): Promise<IpcResult<unknown>> {
    const listener = handlers.get(channel)
    if (!listener) throw new Error(`No handler for ${channel}`)
    return listener(eventFrom(indexUrl), arg)
  }

  it('registers app and settings channels and broadcasts changes', async () => {
    const settingsService = new SettingsService(dir)
    await settingsService.load()
    const broadcast = vi.fn()
    const info: AppInfo = {
      mode: 'desktop',
      user: null,
      version: '1.2.3',
      platform: 'linux',
      systemLocale: 'it-IT'
    }
    const dispose = registerIpcWith({
      registrar,
      broadcast,
      getAppInfo: () => info,
      settingsService
    })

    expect([...handlers.keys()].sort()).toEqual(
      [IPC.app.getInfo, IPC.settings.get, IPC.settings.set].sort()
    )
    expect(await call(IPC.app.getInfo)).toEqual({ ok: true, value: info })
    expect(await call(IPC.settings.get)).toEqual({ ok: true, value: DEFAULT_SETTINGS })

    const expected = { ...DEFAULT_SETTINGS, language: 'it' }
    expect(await call(IPC.settings.set, { language: 'it' })).toEqual({ ok: true, value: expected })
    expect(broadcast).toHaveBeenCalledWith(IPC_EVENTS.settings.changed, expected)

    expect(await call(IPC.settings.set, null)).toMatchObject({
      ok: false,
      error: { code: IPC_ERROR_CODES.invalidRequest }
    })

    dispose()
    await call(IPC.settings.set, { theme: 'dark' })
    expect(broadcast).toHaveBeenCalledTimes(1)
  })
})
