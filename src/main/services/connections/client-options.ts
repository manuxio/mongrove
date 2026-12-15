import { readFile } from 'node:fs/promises'
import type { MongoClientOptions } from 'mongodb'
import { DEFAULT_AUTH_SOURCE } from '@shared/connections/defaults'
import { formatHostList } from '@shared/connections/hosts'
import { describeUri, stripUriCredentials } from '@shared/connections/uri'
import type { ConnectionConfig, ConnectionSecrets, HostPort } from '@shared/types/connection'

export const SERVER_SELECTION_TIMEOUT_MS = 10_000
export const APP_NAME = 'Mongrove'

export interface TunnelEndpoint {
  host: string
  port: number
}

export interface ClientSettings {
  uri: string
  options: MongoClientOptions
}

/** Thrown when a configuration cannot be turned into client options (code in `errors`). */
export class ClientOptionsError extends Error {
  override readonly name = 'ClientOptionsError'

  constructor(
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

export const CLIENT_OPTIONS_ERROR_CODES = {
  invalidUri: 'errors:connection.invalidUri',
  srvOverSsh: 'errors:ssh.srvNotSupported',
  noHost: 'errors:connection.noHost'
} as const

/**
 * The host the SSH tunnel must forward to: the direct host, the first seed of a replica set
 * (ARCHITECTURE decision 6: directConnection to the chosen member) or the first host of a
 * mongodb:// URI. SRV URIs cannot be tunnelled.
 */
export function tunnelTarget(config: ConnectionConfig): HostPort {
  if (config.kind === 'uri') {
    const info = config.uri ? describeUri(config.uri) : null
    if (!info) throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.invalidUri, 'Invalid URI')
    if (info.srv) {
      throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.srvOverSsh, 'SRV over SSH')
    }
    const first = info.hosts[0]
    if (!first) throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.noHost, 'No host')
    return first
  }
  const first = config.hosts[0]
  if (!first) throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.noHost, 'No host')
  return first
}

function isIpAddress(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':')
}

/**
 * Builds the URI and `MongoClientOptions` for a configuration. Pure: no I/O (TLS files are
 * given by path and read by the driver; see `loadSeparateTlsKey` for a separate key file).
 *
 * The URI never contains credentials: user and password travel in `options.auth`.
 */
export function buildClientOptions(
  config: ConnectionConfig,
  secrets: ConnectionSecrets,
  tunnel?: TunnelEndpoint
): ClientSettings {
  const options: MongoClientOptions = {
    appName: APP_NAME,
    serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
    readPreference: config.readPreference
  }

  let uri: string
  if (tunnel) {
    uri = `mongodb://${formatHostList([tunnel])}/`
    options.directConnection = true
  } else if (config.kind === 'direct') {
    const first = config.hosts[0]
    if (!first) throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.noHost, 'No host')
    uri = `mongodb://${formatHostList([first])}/`
    options.directConnection = true
  } else if (config.kind === 'replicaSet') {
    if (config.hosts.length === 0) {
      throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.noHost, 'No host')
    }
    uri = `mongodb://${formatHostList(config.hosts)}/`
    if (config.replicaSetName) options.replicaSet = config.replicaSetName
  } else {
    const stripped = config.uri ? stripUriCredentials(config.uri) : null
    if (!stripped) {
      throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.invalidUri, 'Invalid URI')
    }
    uri = stripped
  }

  if (config.auth.mechanism !== 'none' && config.auth.username) {
    options.auth = { username: config.auth.username }
    if (secrets.password !== undefined) options.auth.password = secrets.password
    options.authSource = config.auth.authSource || DEFAULT_AUTH_SOURCE
    if (config.auth.mechanism !== 'DEFAULT') options.authMechanism = config.auth.mechanism
  }

  options.tls = config.tls.enabled
  if (config.tls.enabled) {
    if (config.tls.caFile) options.tlsCAFile = config.tls.caFile
    if (config.tls.certificateFile && !config.tls.keyFile) {
      options.tlsCertificateKeyFile = config.tls.certificateFile
      if (secrets.tlsKeyPassphrase !== undefined) {
        options.tlsCertificateKeyFilePassword = secrets.tlsKeyPassphrase
      }
    } else if (config.tls.keyFile && secrets.tlsKeyPassphrase !== undefined) {
      // Separate key file: cert/key are loaded by `loadSeparateTlsKey`.
      options.passphrase = secrets.tlsKeyPassphrase
    }
    if (config.tls.allowInvalidCertificates) options.tlsAllowInvalidCertificates = true
    if (config.tls.allowInvalidHostnames) options.tlsAllowInvalidHostnames = true
    // Through a tunnel the socket goes to 127.0.0.1: keep SNI and hostname checks on the
    // real server name.
    if (tunnel) {
      const target = tunnelTarget(config)
      if (!isIpAddress(target.host)) options.servername = target.host
    }
  }

  return { uri, options }
}

/**
 * The driver only reads a combined certificate+key file (`tlsCertificateKeyFile`). When the
 * key is in a separate file, read both and pass them as Node TLS `cert` / `key`.
 */
export async function loadSeparateTlsKey(
  config: ConnectionConfig,
  options: MongoClientOptions,
  read: (path: string) => Promise<Buffer> = (path) => readFile(path)
): Promise<void> {
  if (!config.tls.enabled || !config.tls.keyFile || !config.tls.certificateFile) return
  const [cert, key] = await Promise.all([
    read(config.tls.certificateFile),
    read(config.tls.keyFile)
  ])
  options.cert = cert
  options.key = key
}

/**
 * Replaces the TLS file paths of `options` with their content, read through `read` (server
 * mode: files are uploads, not paths the driver could open). Mirrors what the driver does
 * with the paths: the CA bundle becomes `ca`, a combined certificate+key file becomes both
 * `cert` and `key`, a separate key file is loaded as `key`.
 */
export async function materializeTlsFiles(
  config: ConnectionConfig,
  options: MongoClientOptions,
  read: (path: string) => Promise<Buffer>
): Promise<void> {
  if (!config.tls.enabled) return
  if (options.tlsCAFile) {
    options.ca = await read(options.tlsCAFile)
    delete options.tlsCAFile
  }
  if (options.tlsCertificateKeyFile) {
    const combined = await read(options.tlsCertificateKeyFile)
    options.cert = combined
    options.key = combined
    if (options.tlsCertificateKeyFilePassword !== undefined) {
      options.passphrase = options.tlsCertificateKeyFilePassword
      delete options.tlsCertificateKeyFilePassword
    }
    delete options.tlsCertificateKeyFile
  }
  await loadSeparateTlsKey(config, options, read)
}
