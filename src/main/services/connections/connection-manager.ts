import { readFile as readLocalFile } from 'node:fs/promises'
import { MongoClient, type MongoClientOptions, type TopologyDescriptionChangedEvent } from 'mongodb'
import type {
  ConnectionConfig,
  ConnectionSecrets,
  ConnectionSecretsPatch,
  ConnectionStatus,
  ConnectionTestResult,
  TopologyKind
} from '@shared/types/connection'
import { usesAmbientIdentity, usesOidcBrowser } from '@shared/connections/auth-mechanisms'
import { effectiveAuth } from '@shared/connections/uri'
import { IpcRequestError } from '../../ipc/errors'
import { applyAuthCallbacks } from './auth-callbacks'
import {
  buildClientOptions,
  ClientOptionsError,
  type ClientSettings,
  loadSeparateTlsKey,
  materializeTlsFiles,
  tunnelTarget
} from './client-options'
import type { ClientProvider } from './client-provider'
import { CONNECTION_ERROR_CODES, mapConnectionError, scrubMessage } from './connection-errors'
import type { ConnectionStore } from './connection-store'
import type { OidcBrowserProvider } from './oidc-browser'
import type { KnownHostsStore } from './known-hosts-store'
import { openSshTunnel, type SshTunnel, type SshTunnelOptions } from './ssh-tunnel'

/** What the manager needs from the secret store. */
export interface SecretsReader {
  get(connectionId: string): ConnectionSecrets
}

export interface ConnectionManagerDeps {
  store: ConnectionStore
  secrets: SecretsReader
  /** Trusted SSH host keys: every tunnel checks the server's key against it. */
  knownHosts: Pick<KnownHostsStore, 'check'>
  now?: () => Date
  /** Injectable for tests. */
  openTunnel?: (options: SshTunnelOptions) => Promise<SshTunnel>
  createClient?: (uri: string, options: MongoClientOptions) => MongoClient
  /**
   * Reads the TLS and SSH files named in a configuration. When set (server mode, where they
   * are `upload:` refs), every file is read through it and handed to the driver as content;
   * when missing (desktop), paths are read from the local disk as before.
   */
  readFile?: (path: string) => Promise<Buffer>
  /**
   * OIDC browser sign-in (desktop app only). Missing in server mode, where connections that
   * use it fail with `errors:connection.oidcBrowserUnavailable`.
   */
  oidcBrowser?: OidcBrowserProvider
}

/** Error codes of the authentication setup that are not driver errors. */
export const AUTH_SETUP_ERROR_CODES = {
  oidcBrowserUnavailable: 'errors:connection.oidcBrowserUnavailable',
  shellAuthUnsupported: 'errors:shell.authMechanismUnsupported'
} as const

export type StatusListener = (status: ConnectionStatus) => void

interface ServerInfo {
  topology: TopologyKind
  replicaSetName?: string
  serverVersion?: string
}

interface OpenClient {
  client: MongoClient
  tunnel?: SshTunnel
  info: ServerInfo
}

interface Entry {
  status: ConnectionStatus
  client?: MongoClient
  tunnel?: SshTunnel
  pending?: Promise<ConnectionStatus>
  /** Changes on every connect/disconnect, so a stale connect attempt can detect it. */
  token: object
}

/** Merges a secrets patch into stored secrets (string sets, null/'' deletes, missing keeps). */
export function mergeSecrets(
  stored: ConnectionSecrets,
  patch: ConnectionSecretsPatch
): ConnectionSecrets {
  const result: ConnectionSecrets = { ...stored }
  for (const [name, value] of Object.entries(patch) as [keyof ConnectionSecrets, unknown][]) {
    if (value === undefined) continue
    if (value === null || value === '') delete result[name]
    else if (typeof value === 'string') result[name] = value
  }
  return result
}

/**
 * Owns the live MongoDB clients (and their SSH tunnels). Implements `ClientProvider` for the
 * explorer and query services.
 */
export class ConnectionManager implements ClientProvider {
  private readonly entries = new Map<string, Entry>()
  private readonly listeners = new Set<StatusListener>()
  private readonly now: () => Date
  private readonly openTunnel: (options: SshTunnelOptions) => Promise<SshTunnel>
  private readonly createClient: (uri: string, options: MongoClientOptions) => MongoClient

  constructor(private readonly deps: ConnectionManagerDeps) {
    this.now = deps.now ?? (() => new Date())
    this.openTunnel = deps.openTunnel ?? openSshTunnel
    this.createClient = deps.createClient ?? ((uri, options) => new MongoClient(uri, options))
  }

  getClient(connectionId: string): MongoClient {
    const entry = this.entries.get(connectionId)
    if (!entry?.client || entry.status.state !== 'connected') {
      throw new IpcRequestError(CONNECTION_ERROR_CODES.notConnected, 'Connection is not open')
    }
    return entry.client
  }

  /**
   * URI and driver options for a separate client of an open connection (the SmartShell
   * worker, features/smartshell.md): through the connection's SSH tunnel when it has one,
   * with credentials and TLS material in memory (no file paths), and its own `appName`.
   * Throws `errors:connection.notConnected` when the connection is not open.
   */
  async separateClientSettings(connectionId: string, appName: string): Promise<ClientSettings> {
    const entry = this.entries.get(connectionId)
    if (!entry?.client || entry.status.state !== 'connected') {
      throw new IpcRequestError(CONNECTION_ERROR_CODES.notConnected, 'Connection is not open')
    }
    const config = this.deps.store.require(connectionId)
    // The worker has a clean environment and no file access: it cannot use an identity of
    // this computer, and must never receive one of the server in server mode. The mechanism
    // may also come from the connection string (`effectiveAuth`), not only the settings.
    if (usesAmbientIdentity(effectiveAuth(config))) {
      throw new IpcRequestError(
        AUTH_SETUP_ERROR_CODES.shellAuthUnsupported,
        'The shell cannot use this authentication method'
      )
    }
    const secrets = this.deps.secrets.get(connectionId)
    const settings = buildClientOptions(
      config,
      secrets,
      entry.tunnel ? { host: entry.tunnel.localHost, port: entry.tunnel.localPort } : undefined
    )
    if (usesOidcBrowser(config.auth)) {
      const token = this.deps.oidcBrowser?.accessToken(connectionId)
      if (token === undefined) {
        throw new IpcRequestError(
          AUTH_SETUP_ERROR_CODES.shellAuthUnsupported,
          'No OIDC access token for the shell'
        )
      }
      settings.callbacks = { ...settings.callbacks, oidcAccessToken: token }
    }
    await materializeTlsFiles(config, settings.options, this.deps.readFile ?? readLocalFile)
    settings.options.appName = appName
    return settings
  }

  getConfig(connectionId: string): ConnectionConfig {
    return this.deps.store.require(connectionId)
  }

  status(connectionId: string): ConnectionStatus {
    const entry = this.entries.get(connectionId)
    return entry ? { ...entry.status } : { connectionId, state: 'disconnected' }
  }

  /** Statuses of every connection that is not disconnected. */
  statuses(): ConnectionStatus[] {
    return [...this.entries.values()].map((entry) => ({ ...entry.status }))
  }

  onStatus(listener: StatusListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Opens a saved connection. Resolves with the resulting status: `connected`, or `error` with
   * an i18n code (it does not reject for connection failures). A call while the same
   * connection is connecting returns the same promise; a connected one resolves immediately.
   * Throws `errors:connection.notFound` for an unknown id.
   */
  connect(connectionId: string): Promise<ConnectionStatus> {
    const config = this.deps.store.require(connectionId)
    const existing = this.entries.get(connectionId)
    if (existing?.pending) return existing.pending
    if (existing?.status.state === 'connected') return Promise.resolve({ ...existing.status })

    const token = {}
    const entry: Entry = { status: { connectionId, state: 'connecting' }, token }
    this.entries.set(connectionId, entry)
    this.emit(entry.status)

    const pending = this.runConnect(config, entry).finally(() => {
      delete entry.pending
    })
    entry.pending = pending
    return pending
  }

  private async runConnect(config: ConnectionConfig, entry: Entry): Promise<ConnectionStatus> {
    const id = config.id
    const secrets = this.deps.secrets.get(id)
    let opened: OpenClient
    try {
      opened = await this.open(config, secrets)
    } catch (error) {
      if (this.entries.get(id)?.token !== entry.token) return this.status(id)
      entry.status = { connectionId: id, state: 'error', error: mapConnectionError(error, secrets) }
      this.emit(entry.status)
      return { ...entry.status }
    }

    // Disconnected (or reconnected) while connecting: drop this client.
    if (this.entries.get(id)?.token !== entry.token) {
      await closeQuietly(opened)
      return this.status(id)
    }

    entry.client = opened.client
    if (opened.tunnel) {
      entry.tunnel = opened.tunnel
      opened.tunnel.onClose((error) =>
        this.onTunnelLost(id, entry.token, error.code, error.message)
      )
    }
    entry.status = { connectionId: id, state: 'connected', ...opened.info }
    this.watchTopology(id, entry.token, opened.client)
    this.emit(entry.status)
    this.deps.store.touch(id, this.now()).catch((error: unknown) => {
      console.warn('[connections] cannot record lastConnectedAt:', (error as Error).message)
    })
    return { ...entry.status }
  }

  /**
   * Connection lost (features/error-states.md): when no server of the topology is known any
   * more (heartbeats or operations failed), the status gets `lostSince`; when a server
   * answers again, it is removed. The driver keeps monitoring the servers meanwhile, so the
   * same client recovers by itself.
   */
  private watchTopology(id: string, token: object, client: MongoClient): void {
    client.on('topologyDescriptionChanged', (event: TopologyDescriptionChangedEvent) => {
      const entry = this.entries.get(id)
      if (!entry || entry.token !== token || entry.status.state !== 'connected') return
      this.setLost(entry, !event.newDescription.hasKnownServers)
    })
  }

  private setLost(entry: Entry, lost: boolean): void {
    if (lost === (entry.status.lostSince !== undefined)) return
    if (lost) {
      entry.status = { ...entry.status, lostSince: this.now().toISOString() }
    } else {
      const status = { ...entry.status }
      delete status.lostSince
      entry.status = status
    }
    this.emit(entry.status)
  }

  /**
   * "Reconnect now": a closed or failed connection is opened again (as `connect`); a lost one
   * (`lostSince`) is checked at once with a `ping` on its client, which also wakes the
   * driver's monitors instead of waiting for the next heartbeat. Resolves with the status;
   * it never rejects for connection failures.
   */
  async reconnect(connectionId: string): Promise<ConnectionStatus> {
    const entry = this.entries.get(connectionId)
    if (!entry || entry.status.state === 'disconnected' || entry.status.state === 'error') {
      return this.connect(connectionId)
    }
    if (entry.pending) return entry.pending
    const client = entry.client
    if (!client || entry.status.lostSince === undefined) return this.status(connectionId)
    const token = entry.token
    try {
      await client.db('admin').command({ ping: 1 })
      if (entry.token === token && this.entries.get(connectionId) === entry) {
        this.setLost(entry, false)
      }
    } catch {
      // Still unreachable: the status keeps `lostSince`; the driver keeps trying.
    }
    return this.status(connectionId)
  }

  private onTunnelLost(id: string, token: object, code: string, message: string): void {
    const entry = this.entries.get(id)
    if (!entry || entry.token !== token) return
    const client = entry.client
    delete entry.client
    delete entry.tunnel
    entry.token = {}
    entry.status = { connectionId: id, state: 'error', error: { code, message } }
    this.emit(entry.status)
    void client?.close(true).catch(() => undefined)
  }

  /** Closes a connection (no-op if it is not open). Cancels a connect in progress. */
  async disconnect(connectionId: string): Promise<void> {
    const entry = this.entries.get(connectionId)
    if (!entry) return
    this.entries.delete(connectionId)
    entry.token = {}
    const { client, tunnel } = entry
    delete entry.client
    delete entry.tunnel
    if (client) await client.close(true).catch(() => undefined)
    if (tunnel) await tunnel.close().catch(() => undefined)
    this.emit({ connectionId, state: 'disconnected' })
  }

  /** Closes every connection (app quit). */
  async closeAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((id) => this.disconnect(id)))
  }

  /**
   * Tests a configuration with a temporary client. Secrets missing from `patch` are taken
   * from the stored connection `config.id`. The client and tunnel are always closed.
   */
  async test(
    config: ConnectionConfig,
    patch: ConnectionSecretsPatch
  ): Promise<ConnectionTestResult> {
    const secrets = mergeSecrets(this.deps.secrets.get(config.id), patch)
    const started = performance.now()
    let opened: OpenClient | undefined
    try {
      opened = await this.open(config, secrets)
      return { ok: true, durationMs: Math.round(performance.now() - started), ...opened.info }
    } catch (error) {
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        error: mapConnectionError(error, secrets)
      }
    } finally {
      if (opened) await closeQuietly(opened)
    }
  }

  /** Opens tunnel + client and reads server information; cleans up on failure. */
  private async open(config: ConnectionConfig, secrets: ConnectionSecrets): Promise<OpenClient> {
    let tunnel: SshTunnel | undefined
    let client: MongoClient | undefined
    try {
      if (config.ssh.enabled) {
        const tunnelOptions: SshTunnelOptions = {
          host: config.ssh.host,
          port: config.ssh.port,
          username: config.ssh.username,
          auth: config.ssh.auth,
          target: tunnelTarget(config),
          verifyHostKey: (key) => this.deps.knownHosts.check(config.ssh.host, config.ssh.port, key)
        }
        if (config.ssh.auth === 'password') {
          if (secrets.sshPassword !== undefined) tunnelOptions.password = secrets.sshPassword
        } else {
          if (config.ssh.privateKeyFile) tunnelOptions.privateKeyFile = config.ssh.privateKeyFile
          if (this.deps.readFile) tunnelOptions.readKey = this.deps.readFile
          if (secrets.sshPassphrase !== undefined) tunnelOptions.passphrase = secrets.sshPassphrase
        }
        tunnel = await this.openTunnel(tunnelOptions)
      }
      const { uri, options, callbacks } = buildClientOptions(
        config,
        secrets,
        tunnel ? { host: tunnel.localHost, port: tunnel.localPort } : undefined
      )
      applyAuthCallbacks(options, callbacks)
      if (usesOidcBrowser(config.auth)) {
        if (!this.deps.oidcBrowser) {
          throw new ClientOptionsError(
            AUTH_SETUP_ERROR_CODES.oidcBrowserUnavailable,
            'OIDC browser sign-in is only available in the desktop app'
          )
        }
        options.authMechanismProperties = {
          ...options.authMechanismProperties,
          OIDC_HUMAN_CALLBACK: this.deps.oidcBrowser.callbackFor(config.id)
        }
      }
      if (this.deps.readFile) await materializeTlsFiles(config, options, this.deps.readFile)
      else await loadSeparateTlsKey(config, options)
      client = this.createClient(uri, options)
      await client.connect()
      const info = await probe(client)
      const result: OpenClient = { client, info }
      if (tunnel) result.tunnel = tunnel
      return result
    } catch (error) {
      if (client) await client.close(true).catch(() => undefined)
      const forwardError = tunnel?.lastForwardError
      if (tunnel) await tunnel.close().catch(() => undefined)
      // The driver only sees closed sockets: report why the SSH server could not forward.
      if (forwardError && !isAuthError(error)) throw forwardError
      throw error
    }
  }

  private emit(status: ConnectionStatus): void {
    const copy = { ...status }
    if (copy.error) {
      const { code, message, hostKey } = copy.error
      copy.error = { code, message: scrubMessage(message), ...(hostKey ? { hostKey } : {}) }
    }
    for (const listener of [...this.listeners]) {
      try {
        listener({ ...copy })
      } catch (error) {
        console.error('[connections] status listener failed', error)
      }
    }
  }
}

function isAuthError(error: unknown): boolean {
  const e = error as { code?: unknown; codeName?: unknown }
  return e?.code === 18 || e?.codeName === 'AuthenticationFailed'
}

async function closeQuietly(opened: OpenClient): Promise<void> {
  await opened.client.close(true).catch(() => undefined)
  await opened.tunnel?.close().catch(() => undefined)
}

/** Reads topology and version with `hello` and `buildInfo` (both allowed without auth). */
async function probe(client: MongoClient): Promise<ServerInfo> {
  const admin = client.db('admin')
  const hello = await admin.command({ hello: 1 })
  const info: ServerInfo = { topology: 'standalone' }
  if (hello['msg'] === 'isdbgrid') info.topology = 'sharded'
  else if (typeof hello['setName'] === 'string') {
    info.topology = 'replicaSet'
    info.replicaSetName = hello['setName']
  }
  try {
    const build = await admin.command({ buildInfo: 1 })
    if (typeof build['version'] === 'string') info.serverVersion = build['version']
  } catch {
    // Some restricted deployments refuse buildInfo: the version stays unknown.
  }
  return info
}
