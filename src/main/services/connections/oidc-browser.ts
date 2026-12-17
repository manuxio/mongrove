/**
 * OIDC browser sign-in for the desktop app (features/auth-mechanisms.md). The driver only
 * defines the `OIDC_HUMAN_CALLBACK` hook; the Authorization Code flow with PKCE (local
 * redirect server, browser, token refresh) comes from `@mongodb-js/oidc-plugin`, an optional
 * module loaded at run time: when it is missing the mechanism fails with
 * `errors:connection.mechanismUnavailable` instead of breaking the app.
 *
 * One plugin per connection (the plugin must not be shared between deployments or users),
 * kept in memory for the session: tokens are never written to disk.
 */
import { createRequire } from 'node:module'
import type { OIDCCallbackFunction } from 'mongodb'
import { ClientOptionsError } from './client-options'
import { CONNECTION_ERROR_CODES } from './connection-errors'

export const OIDC_PLUGIN_MODULE = '@mongodb-js/oidc-plugin'

/** The part of the plugin's API used here. */
export interface OidcPlugin {
  readonly mongoClientOptions: {
    readonly authMechanismProperties: { readonly OIDC_HUMAN_CALLBACK: OIDCCallbackFunction }
  }
  destroy(): Promise<void>
}

export interface OidcPluginModule {
  createMongoDBOIDCPlugin(options: {
    openBrowser: (options: { url: string; signal: AbortSignal }) => Promise<void>
    allowedFlows: ('auth-code' | 'device-auth')[]
  }): OidcPlugin
}

export interface OidcBrowserDeps {
  /** Opens a URL in the system browser (`shell.openExternal`). */
  openExternal: (url: string) => Promise<void>
  /** Loads the plugin module; throws when it is not installed. Injectable for tests. */
  load?: () => OidcPluginModule
}

export interface OidcBrowserProvider {
  /** The `OIDC_HUMAN_CALLBACK` for a connection. Throws when the plugin is missing. */
  callbackFor(connectionId: string): OIDCCallbackFunction
  /** The last access token obtained for a connection (SmartShell worker). */
  accessToken(connectionId: string): string | undefined
  /** Drops the tokens of a connection (deleted, or its settings changed). */
  forget(connectionId: string): Promise<void>
  /** Drops every plugin (app quit). */
  dispose(): Promise<void>
}

function loadPlugin(): OidcPluginModule {
  // Not bundled: resolved from node_modules at run time, like the driver's optional modules.
  const name = OIDC_PLUGIN_MODULE
  return createRequire(import.meta.url)(name) as OidcPluginModule
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Only web URLs reach the browser: https, or plain http to this computer (the plugin opens
 * its local redirect server's URL). Plain http to another host would expose the sign-in.
 */
export function isBrowserUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    if (protocol === 'https:') return true
    return protocol === 'http:' && LOOPBACK_HOSTS.has(hostname.toLowerCase())
  } catch {
    return false
  }
}

export function createOidcBrowserProvider(deps: OidcBrowserDeps): OidcBrowserProvider {
  const plugins = new Map<string, OidcPlugin>()
  const tokens = new Map<string, string>()
  let module: OidcPluginModule | undefined

  const pluginFor = (connectionId: string): OidcPlugin => {
    const existing = plugins.get(connectionId)
    if (existing) return existing
    if (!module) {
      try {
        module = (deps.load ?? loadPlugin)()
      } catch {
        throw new ClientOptionsError(
          CONNECTION_ERROR_CODES.mechanismUnavailable,
          `Optional module ${OIDC_PLUGIN_MODULE} is not installed`
        )
      }
    }
    const plugin = module.createMongoDBOIDCPlugin({
      openBrowser: async ({ url }) => {
        if (!isBrowserUrl(url)) throw new Error('Refused to open a non-web URL')
        await deps.openExternal(url)
      },
      allowedFlows: ['auth-code']
    })
    plugins.set(connectionId, plugin)
    return plugin
  }

  return {
    callbackFor(connectionId) {
      const human =
        pluginFor(connectionId).mongoClientOptions.authMechanismProperties.OIDC_HUMAN_CALLBACK
      return async (params) => {
        const response = await human(params)
        tokens.set(connectionId, response.accessToken)
        return response
      }
    },
    accessToken: (connectionId) => tokens.get(connectionId),
    async forget(connectionId) {
      tokens.delete(connectionId)
      const plugin = plugins.get(connectionId)
      plugins.delete(connectionId)
      await plugin?.destroy().catch(() => undefined)
    },
    async dispose() {
      const all = [...plugins.values()]
      plugins.clear()
      tokens.clear()
      await Promise.all(all.map((plugin) => plugin.destroy().catch(() => undefined)))
    }
  }
}
