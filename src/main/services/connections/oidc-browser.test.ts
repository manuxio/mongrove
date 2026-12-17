import type { OIDCCallbackParams } from 'mongodb'
import { describe, expect, it, vi } from 'vitest'
import { ClientOptionsError } from './client-options'
import { CONNECTION_ERROR_CODES } from './connection-errors'
import { createOidcBrowserProvider, isBrowserUrl, type OidcPluginModule } from './oidc-browser'

const PARAMS = { version: 1, timeoutContext: AbortSignal.timeout(1000) } as OIDCCallbackParams

function fakeModule(): {
  module: OidcPluginModule
  created: { openBrowser: (o: { url: string; signal: AbortSignal }) => Promise<void> }[]
  destroyed: number
} {
  const state = {
    created: [] as { openBrowser: (o: { url: string; signal: AbortSignal }) => Promise<void> }[],
    destroyed: 0,
    module: undefined as unknown as OidcPluginModule
  }
  state.module = {
    createMongoDBOIDCPlugin: (options) => {
      state.created.push(options)
      const n = state.created.length
      return {
        mongoClientOptions: {
          authMechanismProperties: {
            OIDC_HUMAN_CALLBACK: () => Promise.resolve({ accessToken: `token-${n}` })
          }
        },
        destroy: () => {
          state.destroyed++
          return Promise.resolve()
        }
      }
    }
  }
  return state
}

describe('OIDC browser provider', () => {
  it('keeps one plugin per connection and remembers the last access token', async () => {
    const fake = fakeModule()
    const provider = createOidcBrowserProvider({
      openExternal: () => Promise.resolve(),
      load: () => fake.module
    })
    expect(provider.accessToken('a')).toBeUndefined()
    expect((await provider.callbackFor('a')(PARAMS)).accessToken).toBe('token-1')
    expect((await provider.callbackFor('a')(PARAMS)).accessToken).toBe('token-1')
    expect((await provider.callbackFor('b')(PARAMS)).accessToken).toBe('token-2')
    expect(fake.created).toHaveLength(2)
    expect(provider.accessToken('a')).toBe('token-1')
    await provider.forget('a')
    expect(provider.accessToken('a')).toBeUndefined()
    await provider.dispose()
    expect(fake.destroyed).toBe(2)
  })

  it('opens only web URLs in the browser', async () => {
    const fake = fakeModule()
    const openExternal = vi.fn(() => Promise.resolve())
    const provider = createOidcBrowserProvider({ openExternal, load: () => fake.module })
    provider.callbackFor('a')
    const open = fake.created[0]?.openBrowser
    const signal = new AbortController().signal
    await open?.({ url: 'http://localhost:27097/start', signal })
    await expect(open?.({ url: 'file:///etc/passwd', signal })).rejects.toThrow()
    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(isBrowserUrl('https://idp.example.com/authorize')).toBe(true)
    expect(isBrowserUrl('javascript:alert(1)')).toBe(false)
    expect(isBrowserUrl('http://localhost:27097/redirect')).toBe(true)
    expect(isBrowserUrl('http://127.0.0.1:27097/redirect')).toBe(true)
    expect(isBrowserUrl('http://[::1]:27097/redirect')).toBe(true)
    expect(isBrowserUrl('http://idp.example.com/authorize')).toBe(false)
    expect(isBrowserUrl('http://localhost.example.com/authorize')).toBe(false)
  })

  it('reports a missing plugin module as an unavailable mechanism', () => {
    const provider = createOidcBrowserProvider({
      openExternal: () => Promise.resolve(),
      load: () => {
        throw new Error('Cannot find module')
      }
    })
    try {
      provider.callbackFor('a')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(ClientOptionsError)
      expect((error as ClientOptionsError).code).toBe(CONNECTION_ERROR_CODES.mechanismUnavailable)
    }
  })

  it('loads the plugin installed with the app', async () => {
    const provider = createOidcBrowserProvider({ openExternal: () => Promise.resolve() })
    expect(provider.callbackFor('a')).toBeTypeOf('function')
    await provider.dispose()
  })
})
