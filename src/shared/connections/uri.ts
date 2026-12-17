/**
 * Pure parser for mongodb:// and mongodb+srv:// connection strings. Runs in main and in the
 * renderer, so it uses no Node API. Multi-host URIs are not valid WHATWG URLs, so the string is
 * split by hand following the MongoDB connection string specification.
 */
import {
  READ_PREFERENCE_MODES,
  type AuthConfig,
  type AuthMechanism,
  type ConnectionConfig,
  type ConnectionSecrets,
  type HostPort,
  type ReadPreferenceMode
} from '../types/connection'
import { DEFAULT_MONGO_PORT, defaultConnectionFields } from './defaults'
import { formatHostList } from './hosts'
import {
  AUTH_MECHANISMS,
  OIDC_ENVIRONMENTS,
  isPasswordMechanism,
  normalizeAuth,
  usesPassword
} from './auth-mechanisms'

/** Error codes (namespace `errors`) returned by `parseConnectionUri`. */
export const URI_ERROR_CODES = {
  invalidScheme: 'errors:uri.invalidScheme',
  noHost: 'errors:uri.noHost',
  invalidHost: 'errors:uri.invalidHost',
  invalidPort: 'errors:uri.invalidPort',
  srvHost: 'errors:uri.srvHost',
  invalidEncoding: 'errors:uri.invalidEncoding',
  invalidOption: 'errors:uri.invalidOption',
  unsupportedAuthMechanism: 'errors:uri.unsupportedAuthMechanism'
} as const

export type UriErrorCode = (typeof URI_ERROR_CODES)[keyof typeof URI_ERROR_CODES]

export type ParsedUriConfig = Omit<ConnectionConfig, 'id' | 'name' | 'createdAt'> & { name: string }

export type ParseUriResult =
  | { ok: true; config: ParsedUriConfig; secrets: ConnectionSecrets }
  | { ok: false; code: UriErrorCode }

class UriError extends Error {
  constructor(readonly code: UriErrorCode) {
    super(code)
  }
}

interface UriParts {
  srv: boolean
  /** Raw (still percent-encoded) user info, without the `@`. */
  userInfo?: string
  /** Raw host list, as written. */
  hostList: string
  /** Everything after the host list (`/db?opts`), possibly empty. */
  tail: string
  /** Decoded path database (`/db`), if any. */
  database?: string
  /** Decoded options, lower-cased keys; the last value wins. */
  options: Map<string, string>
}

const SCHEME = /^(mongodb(?:\+srv)?):\/\//i
const HOST_NAME = /^[A-Za-z0-9._~%!$&'*+;=-]+$/

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new UriError(URI_ERROR_CODES.invalidEncoding)
  }
}

function splitUri(input: string): UriParts {
  const uri = input.trim()
  const scheme = SCHEME.exec(uri)
  if (!scheme?.[1]) throw new UriError(URI_ERROR_CODES.invalidScheme)
  const srv = scheme[1].toLowerCase() === 'mongodb+srv'
  const rest = uri.slice(scheme[0].length)

  // User info ends at the last "@" before the query string (passwords may contain "/").
  const queryStart = rest.indexOf('?')
  const beforeQuery = queryStart === -1 ? rest : rest.slice(0, queryStart)
  const at = beforeQuery.lastIndexOf('@')
  const userInfo = at === -1 ? undefined : rest.slice(0, at)
  const afterUser = at === -1 ? rest : rest.slice(at + 1)

  const hostEnd = afterUser.search(/[/?]/)
  const hostList = hostEnd === -1 ? afterUser : afterUser.slice(0, hostEnd)
  const tail = hostEnd === -1 ? '' : afterUser.slice(hostEnd)

  let database: string | undefined
  let query = ''
  if (tail.startsWith('/')) {
    const q = tail.indexOf('?')
    const path = q === -1 ? tail.slice(1) : tail.slice(1, q)
    query = q === -1 ? '' : tail.slice(q + 1)
    if (path !== '') database = decode(path)
  } else if (tail.startsWith('?')) {
    query = tail.slice(1)
  }

  const options = new Map<string, string>()
  for (const pair of query.split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    const key = decode(eq === -1 ? pair : pair.slice(0, eq)).toLowerCase()
    const value = eq === -1 ? '' : decode(pair.slice(eq + 1).replace(/\+/g, ' '))
    options.set(key, value)
  }

  const parts: UriParts = { srv, hostList, tail, options }
  if (userInfo !== undefined) parts.userInfo = userInfo
  if (database !== undefined) parts.database = database
  return parts
}

function parseHost(raw: string, srv: boolean): HostPort {
  let host: string
  let portText: string | undefined
  if (raw.startsWith('[')) {
    const close = raw.indexOf(']')
    if (close === -1) throw new UriError(URI_ERROR_CODES.invalidHost)
    host = raw.slice(1, close)
    const after = raw.slice(close + 1)
    if (after !== '') {
      if (!after.startsWith(':')) throw new UriError(URI_ERROR_CODES.invalidHost)
      portText = after.slice(1)
    }
    if (!/^[0-9A-Fa-f:.%a-z]+$/.test(host)) throw new UriError(URI_ERROR_CODES.invalidHost)
  } else {
    const colon = raw.indexOf(':')
    host = colon === -1 ? raw : raw.slice(0, colon)
    if (colon !== -1) portText = raw.slice(colon + 1)
    host = decode(host)
    if (host === '' || !HOST_NAME.test(host) || host.includes('/'))
      throw new UriError(URI_ERROR_CODES.invalidHost)
  }
  if (host === '') throw new UriError(URI_ERROR_CODES.invalidHost)
  if (portText !== undefined && srv) throw new UriError(URI_ERROR_CODES.srvHost)
  let port = DEFAULT_MONGO_PORT
  if (portText !== undefined) {
    if (!/^\d{1,5}$/.test(portText)) throw new UriError(URI_ERROR_CODES.invalidPort)
    port = Number(portText)
    if (port < 1 || port > 65535) throw new UriError(URI_ERROR_CODES.invalidPort)
  }
  return { host, port }
}

function parseHosts(parts: UriParts): HostPort[] {
  if (parts.hostList === '') throw new UriError(URI_ERROR_CODES.noHost)
  const hosts = parts.hostList.split(',').map((raw) => parseHost(raw, parts.srv))
  if (parts.srv && hosts.length !== 1) throw new UriError(URI_ERROR_CODES.srvHost)
  return hosts
}

function parseBoolean(value: string): boolean {
  const lower = value.toLowerCase()
  if (lower === 'true') return true
  if (lower === 'false') return false
  throw new UriError(URI_ERROR_CODES.invalidOption)
}

function optionalBoolean(options: Map<string, string>, key: string): boolean | undefined {
  const value = options.get(key)
  return value === undefined ? undefined : parseBoolean(value)
}

function parseMechanism(value: string | undefined, hasUser: boolean): AuthMechanism {
  if (value === undefined || value === '') return hasUser ? 'DEFAULT' : 'none'
  const upper = value.toUpperCase()
  const mechanism = AUTH_MECHANISMS.find((m) => m !== 'none' && m === upper)
  if (!mechanism) throw new UriError(URI_ERROR_CODES.unsupportedAuthMechanism)
  // DEFAULT and SCRAM without a user name mean "no authentication".
  if (isPasswordMechanism(mechanism) && !hasUser) return 'none'
  return mechanism
}

/**
 * `authMechanismProperties` (`KEY:value,KEY:value`, already percent-decoded) as a map with
 * upper-case keys. A value may contain ":" (the first one separates key and value).
 */
function parseMechanismProperties(value: string | undefined): Map<string, string> {
  const props = new Map<string, string>()
  if (!value) return props
  for (const pair of value.split(',')) {
    const colon = pair.indexOf(':')
    if (colon <= 0) throw new UriError(URI_ERROR_CODES.invalidOption)
    props.set(pair.slice(0, colon).trim().toUpperCase(), pair.slice(colon + 1).trim())
  }
  return props
}

/** Kerberos, AWS and OIDC settings from the mechanism properties. */
function applyMechanismProperties(auth: AuthConfig, props: Map<string, string>): void {
  if (auth.mechanism === 'GSSAPI') {
    const kerberos: NonNullable<AuthConfig['kerberos']> = {}
    const serviceName = props.get('SERVICE_NAME')
    const serviceRealm = props.get('SERVICE_REALM')
    if (serviceName) kerberos.serviceName = serviceName
    if (serviceRealm) kerberos.serviceRealm = serviceRealm
    const canonicalize = props.get('CANONICALIZE_HOST_NAME')?.toLowerCase()
    if (canonicalize === 'true' || canonicalize === 'forwardandreverse') {
      kerberos.canonicalizeHostName = 'forwardAndReverse'
    } else if (canonicalize === 'forward') {
      kerberos.canonicalizeHostName = 'forward'
    } else if (canonicalize !== undefined && canonicalize !== 'false' && canonicalize !== 'none') {
      throw new UriError(URI_ERROR_CODES.invalidOption)
    }
    auth.kerberos = kerberos
  } else if (auth.mechanism === 'MONGODB-OIDC') {
    const environment = props.get('ENVIRONMENT')?.toLowerCase()
    if (environment === undefined || environment === '') {
      auth.oidc = { flow: 'browser' }
    } else {
      const env = OIDC_ENVIRONMENTS.find((e) => e === environment)
      if (!env) throw new UriError(URI_ERROR_CODES.invalidOption)
      auth.oidc = { flow: 'machine', environment: env }
      const resource = props.get('TOKEN_RESOURCE')
      if (resource) auth.oidc.tokenResource = resource
    }
  }
}

function parseReadPreference(value: string | undefined): ReadPreferenceMode {
  if (value === undefined) return 'primary'
  const mode = READ_PREFERENCE_MODES.find((m) => m.toLowerCase() === value.toLowerCase())
  if (!mode) throw new UriError(URI_ERROR_CODES.invalidOption)
  return mode
}

/** The URI without user info (no username, no password). Throws nothing: returns null if invalid. */
export function stripUriCredentials(uri: string): string | null {
  try {
    const parts = splitUri(uri)
    return `${parts.srv ? 'mongodb+srv' : 'mongodb'}://${parts.hostList}${parts.tail}`
  } catch {
    return null
  }
}

/** True if the URI carries a password in its user info. */
export function uriHasPassword(uri: string): boolean {
  try {
    const info = splitUri(uri).userInfo
    return info !== undefined && info.includes(':')
  } catch {
    return false
  }
}

/** Basic facts about a URI used by main (tunnel target) and labels; null if invalid. */
export function describeUri(
  uri: string
): { srv: boolean; hosts: HostPort[]; replicaSet?: string } | null {
  try {
    const parts = splitUri(uri)
    const replicaSet = parts.options.get('replicaset')
    const result: { srv: boolean; hosts: HostPort[]; replicaSet?: string } = {
      srv: parts.srv,
      hosts: parseHosts(parts)
    }
    if (replicaSet) result.replicaSet = replicaSet
    return result
  } catch {
    return null
  }
}

/**
 * Parses a connection string into a connection configuration plus its secrets.
 *
 * - `mongodb+srv://` → kind `uri`, the URI stored without credentials;
 * - `mongodb://` with one host and no `replicaSet` (or `directConnection=true`) → `direct`;
 * - `mongodb://` with `replicaSet` → `replicaSet` with the seed list;
 * - `mongodb://` with several hosts and no replica set (e.g. mongos) → `uri`.
 *
 * The suggested name is the first host.
 */
export function parseConnectionUri(uri: string): ParseUriResult {
  try {
    return parseOrThrow(uri)
  } catch (error) {
    if (error instanceof UriError) return { ok: false, code: error.code }
    throw error
  }
}

function parseOrThrow(uri: string): ParseUriResult {
  const parts = splitUri(uri)
  const hosts = parseHosts(parts)
  const { options } = parts

  let username: string | undefined
  let password: string | undefined
  if (parts.userInfo !== undefined && parts.userInfo !== '') {
    const colon = parts.userInfo.indexOf(':')
    username = decode(colon === -1 ? parts.userInfo : parts.userInfo.slice(0, colon))
    if (colon !== -1) password = decode(parts.userInfo.slice(colon + 1))
    if (username === '') username = undefined
  }

  const config: ParsedUriConfig = { name: hosts[0]?.host ?? '', ...defaultConnectionFields() }

  // Authentication.
  const mechanism = parseMechanism(options.get('authmechanism'), username !== undefined)
  const props = parseMechanismProperties(options.get('authmechanismproperties'))
  const auth: AuthConfig = { mechanism }
  if (mechanism === 'MONGODB-AWS') {
    // An access key in the user info; otherwise the AWS environment.
    auth.aws = { source: username !== undefined ? 'accessKey' : 'environment' }
  }
  applyMechanismProperties(auth, props)
  if (username !== undefined) auth.username = username
  if (isPasswordMechanism(mechanism)) {
    const authSource = options.get('authsource') || parts.database
    if (authSource) auth.authSource = authSource
  }
  config.auth = normalizeAuth(auth)

  // TLS.
  const tls = optionalBoolean(options, 'tls')
  const ssl = optionalBoolean(options, 'ssl')
  if (tls !== undefined && ssl !== undefined && tls !== ssl) {
    throw new UriError(URI_ERROR_CODES.invalidOption)
  }
  const insecure = optionalBoolean(options, 'tlsinsecure') ?? false
  config.tls = {
    // X.509 cannot work without TLS: on unless the string turns it off.
    enabled: tls ?? ssl ?? (parts.srv || mechanism === 'MONGODB-X509'),
    allowInvalidCertificates:
      insecure || (optionalBoolean(options, 'tlsallowinvalidcertificates') ?? false),
    allowInvalidHostnames:
      insecure || (optionalBoolean(options, 'tlsallowinvalidhostnames') ?? false)
  }
  const caFile = options.get('tlscafile')
  if (caFile) config.tls.caFile = caFile
  const certFile = options.get('tlscertificatekeyfile')
  if (certFile) config.tls.certificateFile = certFile

  config.readPreference = parseReadPreference(options.get('readpreference'))

  const replicaSet = options.get('replicaset') || undefined
  const directConnection = optionalBoolean(options, 'directconnection')
  if (directConnection === true && hosts.length > 1) {
    throw new UriError(URI_ERROR_CODES.invalidOption)
  }
  if (directConnection === true && parts.srv) {
    throw new UriError(URI_ERROR_CODES.invalidOption)
  }

  if (parts.srv) {
    config.kind = 'uri'
    config.hosts = []
    config.uri = `mongodb+srv://${parts.hostList}${parts.tail}`
    if (replicaSet) config.replicaSetName = replicaSet
  } else if (directConnection === true || (hosts.length === 1 && !replicaSet)) {
    config.kind = 'direct'
    config.hosts = hosts.slice(0, 1)
  } else if (replicaSet) {
    config.kind = 'replicaSet'
    config.hosts = hosts
    config.replicaSetName = replicaSet
  } else {
    config.kind = 'uri'
    config.hosts = []
    config.uri = `mongodb://${formatHostList(hosts)}${parts.tail}`
  }

  const secrets: ConnectionSecrets = {}
  if (password !== undefined && password !== '' && usesPassword(config.auth)) {
    secrets.password = password
  }
  const sessionToken = props.get('AWS_SESSION_TOKEN')
  if (sessionToken && config.auth.aws?.source === 'accessKey') {
    secrets.awsSessionToken = sessionToken
  }
  const tlsPassword = options.get('tlscertificatekeyfilepassword')
  if (tlsPassword) secrets.tlsKeyPassphrase = tlsPassword

  // Keep the URI free of the key file password too; the mechanism properties (which may
  // hold a session token) are in `config.auth` now.
  if (config.uri && tlsPassword !== undefined) {
    config.uri = removeUriOption(config.uri, 'tlscertificatekeyfilepassword')
  }
  if (config.uri && options.has('authmechanismproperties')) {
    config.uri = removeUriOption(config.uri, 'authmechanismproperties')
  }
  return { ok: true, config, secrets }
}

/** The URI without the option `lowerKey` (compared case-insensitively). */
export function removeUriOption(uri: string, lowerKey: string): string {
  const q = uri.indexOf('?')
  if (q === -1) return uri
  const kept = uri
    .slice(q + 1)
    .split('&')
    .filter((pair) => {
      const eq = pair.indexOf('=')
      const key = eq === -1 ? pair : pair.slice(0, eq)
      try {
        return decodeURIComponent(key).toLowerCase() !== lowerKey
      } catch {
        return true
      }
    })
  return kept.length === 0 ? uri.slice(0, q) : `${uri.slice(0, q)}?${kept.join('&')}`
}
