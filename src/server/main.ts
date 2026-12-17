/**
 * Entry point of Mongrove's server mode (features/server-mode.md): `npm run start:server`,
 * or `node out/server/main.js`. Configuration comes from the environment (see config.ts).
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createServerApp } from './app'
import { ConfigError, loadConfig } from './config'
import { gridFsMaxUploadBytes } from './gridfs/limits'
import { startHttpServer, type RunningServer } from './http/server'
import { SERVER_VERSION } from './version'

const SHUTDOWN_TIMEOUT_MS = 10_000

async function main(): Promise<void> {
  let config
  let gridFsUploadLimit
  try {
    // The web build sits next to the server build: out/server + out/web.
    config = loadConfig(process.env, { staticDir: join(import.meta.dirname, '..', 'web') })
    gridFsUploadLimit = gridFsMaxUploadBytes(process.env)
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`[server] ${error.message}`)
      process.exit(1)
    }
    throw error
  }

  if (config.auth === 'mock') {
    console.warn(
      '[server] WARNING: MONGROVE_AUTH=mock: simulated sign-in, anyone can sign in as anyone. ' +
        'Do not use it in production.'
    )
  }
  if (config.oidc) {
    const oidc = config.oidc
    console.log(
      `[server] OpenID Connect sign-in: issuer ${oidc.issuer}, client ${oidc.clientId} ` +
        `(${oidc.clientSecret === undefined ? 'public client, PKCE' : 'confidential client'}), ` +
        `redirect URI ${oidc.redirectUri}`
    )
    if (oidc.issuer.startsWith('http:')) {
      console.warn(
        '[server] WARNING: MONGROVE_OIDC_ISSUER is plain http: tokens travel unencrypted.'
      )
    }
  }
  if (config.local) {
    const where = config.state ? 'the state database' : `${config.dataDir}/local-users.json`
    console.log(
      `[server] Local sign-in: accounts in ${where}, first administrator "${config.local.admin}"`
    )
  }
  if (config.admins.size === 0 && config.adminGroups.size === 0) {
    console.warn(
      '[server] MONGROVE_ADMINS and MONGROVE_ADMIN_GROUPS are empty: nobody can manage connections.'
    )
  }
  await mkdir(config.dataDir, { recursive: true })

  const app = await createServerApp(config, { gridFsMaxUploadBytes: gridFsUploadLimit })
  const warnMcpHttp = (enabled: boolean): void => {
    if (enabled && !config.publicUrl.startsWith('https:')) {
      console.warn(
        `[mcp] WARNING: the MCP server is on but MONGROVE_PUBLIC_URL (${config.publicUrl}) is ` +
          'not https: OAuth clients need TLS (except on localhost); personal tokens travel in ' +
          'clear text. Put TLS on the ingress.'
      )
    }
  }
  warnMcpHttp(app.mcpSwitch.enabled)
  app.mcpSwitch.onChange(warnMcpHttp)
  let running: RunningServer
  try {
    running = await startHttpServer(app, config.port, { log: (m) => console.log(m) })
  } catch (error) {
    await app.close()
    throw error
  }
  console.log(
    `[server] Mongrove ${SERVER_VERSION} listening on port ${running.port} (public URL ${config.publicUrl})`
  )

  let stopping = false
  const stop = (signal: string): void => {
    if (stopping) return
    stopping = true
    console.log(`[server] ${signal} received, shutting down`)
    const timer = setTimeout(() => {
      console.error('[server] shutdown timed out')
      process.exit(1)
    }, SHUTDOWN_TIMEOUT_MS)
    timer.unref()
    running
      .close()
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        console.error('[server] shutdown failed', error)
        process.exit(1)
      })
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
}

main().catch((error: unknown) => {
  console.error('[server] failed to start', error)
  process.exit(1)
})
