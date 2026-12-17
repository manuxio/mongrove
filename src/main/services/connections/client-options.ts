import { readFile } from 'node:fs/promises'
import type { AuthMechanismProperties, MongoClientOptions } from 'mongodb'
import { EXTERNAL_AUTH_SOURCE, isPasswordMechanism } from '@shared/connections/auth-mechanisms'
import { DEFAULT_AUTH_SOURCE } from '@shared/connections/defaults'
import { formatHostList } from '@shared/connections/hosts'
import {
  describeUri,
  disallowedStoredUriOptions,
  stripUriCredentials
} from '@shared/connections/uri'
import type { ConnectionConfig, ConnectionSecrets, HostPort } from '@shared/types/connection'
import type { AuthCallbackData } from './auth-callbacks'

export const SERVER_SELECTION_TIMEOUT_MS = 10_000
export const APP_NAME = 'Mongrove'

export interface TunnelEndpoint {
  host: string
  port: number
}

export interface ClientSettings {
  uri: string
  /** Plain data only (no functions): the settings may be sent to the SmartShell worker. */
  options: MongoClientOptions
  /** Credentials the driver takes as callbacks; see `applyAuthCallbacks`. */
  callbacks?: AuthCallbackData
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
  noHost: 'errors:connection.noHost',
  x509NeedsCertificate: 'errors:connection.x509NeedsCertificate',
  uriOptionNotAllowed: 'errors:connection.uriOptionNotAllowed'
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

  // Defense in depth: saved configurations are validated, but a connection string must never
  // hand the driver files, secrets, an identity or weaker TLS checks the settings do not show.
  if (config.kind === 'uri') {
    const disallowed = config.uri ? disallowedStoredUriOptions(config.uri) : null
    if (disallowed === null) {
      throw new ClientOptionsError(CLIENT_OPTIONS_ERROR_CODES.invalidUri, 'Invalid URI')
    }
    if (disallowed.length > 0) {
      throw new ClientOptionsError(
        CLIENT_OPTIONS_ERROR_CODES.uriOptionNotAllowed,
        `Connection string option not allowed: ${disallowed.join(', ')}`
      )
    }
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

  const callbacks = applyAuth(config, secrets, options)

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

  return callbacks ? { uri, options, callbacks } : { uri, options }
}

/**
 * Sets the authentication options of `config.auth` and returns the credentials that the
 * driver takes as callbacks. The OIDC browser sign-in callback is added by the caller
 * (desktop app only, `ConnectionManager`).
 */
function applyAuth(
  config: ConnectionConfig,
  secrets: ConnectionSecrets,
  options: MongoClientOptions
): AuthCallbackData | undefined {
  const { auth } = config
  const { mechanism } = auth
  if (mechanism === 'none') return undefined

  if (isPasswordMechanism(mechanism)) {
    if (!auth.username) return undefined
    options.auth = { username: auth.username }
    if (secrets.password !== undefined) options.auth.password = secrets.password
    options.authSource = auth.authSource || DEFAULT_AUTH_SOURCE
    if (mechanism !== 'DEFAULT') options.authMechanism = mechanism
    return undefined
  }

  options.authMechanism = mechanism
  options.authSource = EXTERNAL_AUTH_SOURCE
  switch (mechanism) {
    case 'MONGODB-X509':
      if (!config.tls.enabled || !config.tls.certificateFile) {
        throw new ClientOptionsError(
          CLIENT_OPTIONS_ERROR_CODES.x509NeedsCertificate,
          'X.509 needs TLS with a client certificate'
        )
      }
      // The driver wants both keys; X.509 has no password.
      if (auth.username) options.auth = { username: auth.username, password: undefined }
      return undefined
    case 'PLAIN':
      options.auth = { username: auth.username ?? '', password: secrets.password ?? '' }
      return undefined
    case 'GSSAPI': {
      options.auth = { username: auth.username ?? '', password: secrets.password || undefined }
      const props: AuthMechanismProperties = {}
      if (auth.kerberos?.serviceName) props.SERVICE_NAME = auth.kerberos.serviceName
      if (auth.kerberos?.serviceRealm) props.SERVICE_REALM = auth.kerberos.serviceRealm
      const canonicalize = auth.kerberos?.canonicalizeHostName
      if (canonicalize && canonicalize !== 'none') props.CANONICALIZE_HOST_NAME = canonicalize
      if (Object.keys(props).length > 0) options.authMechanismProperties = props
      return undefined
    }
    case 'MONGODB-AWS': {
      // Driver 7 takes no user/password for AWS: an access key goes through a provider.
      if (auth.aws?.source !== 'accessKey') return undefined
      const aws: NonNullable<AuthCallbackData['aws']> = {
        accessKeyId: auth.username ?? '',
        secretAccessKey: secrets.password ?? ''
      }
      if (secrets.awsSessionToken) aws.sessionToken = secrets.awsSessionToken
      return { aws }
    }
    case 'MONGODB-OIDC': {
      const oidc = auth.oidc ?? { flow: 'browser' }
      if (auth.username) options.auth = { username: auth.username, password: undefined }
      if (oidc.flow === 'machine') {
        const props: AuthMechanismProperties = {}
        if (oidc.environment) props.ENVIRONMENT = oidc.environment
        if (oidc.tokenResource) props.TOKEN_RESOURCE = oidc.tokenResource
        options.authMechanismProperties = props
      } else if (oidc.trustedEndpoint) {
        options.authMechanismProperties = { ALLOWED_HOSTS: ['*'] }
      }
      return undefined
    }
  }
  return undefined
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
