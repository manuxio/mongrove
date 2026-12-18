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
  usesPassword,
  usesSessionToken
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
  unsupportedAuthMechanism: 'errors:uri.unsupportedAuthMechanism',
  unsupportedOption: 'errors:uri.unsupportedOption'
} as const

export type UriErrorCode = (typeof URI_ERROR_CODES)[keyof typeof URI_ERROR_CODES]

export type ParsedUriConfig = Omit<ConnectionConfig, 'id' | 'name' | 'createdAt'> & { name: string }

export type ParseUriResult =
  | { ok: true; config: ParsedUriConfig; secrets: ConnectionSecrets }
  /** `detail`: the offending option names (data, not translated), for `unsupportedOption`. */
  | { ok: false; code: UriErrorCode; detail?: string }

class UriError extends Error {
  constructor(
    readonly code: UriErrorCode,
    readonly detail?: string
  ) {
    super(code)
  }
}

/**
 * Options (lower case) a saved `uri` connection keeps in its connection string: they reach
 * the driver as written, so only options that read no file, carry no secret, choose no
 * identity and weaken no check are allowed (pool, timeouts, write and read concern…).
 */
export const STORED_URI_OPTIONS: ReadonlySet<string> = new Set([
  'appname',
  'compressors',
  'zlibcompressionlevel',
  'connecttimeoutms',
  'sockettimeoutms',
  'serverselectiontimeoutms',
  'serverselectiontryonce',
  'heartbeatfrequencyms',
  'servermonitoringmode',
  'localthresholdms',
  'maxpoolsize',
  'minpoolsize',
  'maxidletimems',
  'maxconnecting',
  'waitqueuetimeoutms',
  'timeoutms',
  'srvmaxhosts',
  'srvservicename',
  'replicaset',
  'directconnection',
  'loadbalanced',
  'retrywrites',
  'retryreads',
  'w',
  'wtimeoutms',
  'journal',
  'readconcernlevel',
  'readpreferencetags',
  'maxstalenessseconds'
])

/**
 * Prefixes (lower case) of options other MongoDB clients add for themselves, such as
 * `3t.uriVersion` and `3t.connection.name` in Studio 3T connection strings. The driver
 * ignores them: Mongrove drops them silently and never stores them. A connection name among
 * them (`3t.connection.name`) becomes the connection's name.
 */
const CLIENT_OPTION_PREFIXES = ['3t.'] as const

const CLIENT_CONNECTION_NAME = '3t.connection.name'

/** Longest connection name taken from a connection string (the store's own limit). */
const MAX_CLIENT_NAME = 200

function isClientOption(key: string): boolean {
  return CLIENT_OPTION_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/**
 * Options (lower case) the parser turns into the structured settings (TLS tab, Authentication
 * tab, read preference) or into secrets. They never stay in a saved connection string, so
 * the file rules (server mode: uploads only) and the dialog apply to them.
 */
export const MAPPED_URI_OPTIONS: ReadonlySet<string> = new Set([
  'tls',
  'ssl',
  'tlsinsecure',
  'tlsallowinvalidcertificates',
  'tlsallowinvalidhostnames',
  'tlscafile',
  'tlscertificatekeyfile',
  'tlscertificatekeyfilepassword',
  'authmechanism',
  'authmechanismproperties',
  'authsource',
  'readpreference'
])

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
  /** `/db` part of the tail as written (possibly empty). */
  rawPath: string
  /** Every `key=value` pair as written, with its decoded lower-case key. */
  rawPairs: { key: string; raw: string }[]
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
  let rawPath = ''
  if (tail.startsWith('/')) {
    const q = tail.indexOf('?')
    const path = q === -1 ? tail.slice(1) : tail.slice(1, q)
    rawPath = q === -1 ? tail : tail.slice(0, q)
    query = q === -1 ? '' : tail.slice(q + 1)
    if (path !== '') database = decode(path)
  } else if (tail.startsWith('?')) {
    query = tail.slice(1)
  }

  const options = new Map<string, string>()
  const rawPairs: { key: string; raw: string }[] = []
  for (const pair of query.split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    const key = decode(eq === -1 ? pair : pair.slice(0, eq)).toLowerCase()
    const value = eq === -1 ? '' : decode(pair.slice(eq + 1).replace(/\+/g, ' '))
    options.set(key, value)
    rawPairs.push({ key, raw: pair })
  }

  const parts: UriParts = { srv, hostList, tail, options, rawPath, rawPairs }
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
    if (!/^[0-9A-Fa-z:.%]+$/.test(host)) throw new UriError(URI_ERROR_CODES.invalidHost)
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
    return parseOrThrow(splitUri(uri), false)
  } catch (error) {
    if (error instanceof UriError) {
      return error.detail === undefined
        ? { ok: false, code: error.code }
        : { ok: false, code: error.code, detail: error.detail }
    }
    throw error
  }
}

/** Options that are neither kept nor mapped (proxies, revocation lists…): refused. */
function unsupportedOptions(parts: UriParts): string[] {
  return [...parts.options.keys()].filter(
    (key) => !STORED_URI_OPTIONS.has(key) && !MAPPED_URI_OPTIONS.has(key) && !isClientOption(key)
  )
}

/** Decoded user name and password of the user info, if any. */
function credentialsOf(parts: UriParts): { username?: string; password?: string } {
  const result: { username?: string; password?: string } = {}
  if (parts.userInfo === undefined || parts.userInfo === '') return result
  const colon = parts.userInfo.indexOf(':')
  const username = decode(colon === -1 ? parts.userInfo : parts.userInfo.slice(0, colon))
  if (username !== '') result.username = username
  if (colon !== -1) result.password = decode(parts.userInfo.slice(colon + 1))
  return result
}

/** The authentication settings a connection string asks for, with `username` as the user. */
function authFromParts(parts: UriParts, username: string | undefined): AuthConfig {
  const { options } = parts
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
  return normalizeAuth(auth)
}

/** The connection string a `uri` connection stores: no user info, only `STORED_URI_OPTIONS`. */
function storedUriOf(parts: UriParts, hostList: string): string {
  const kept = parts.rawPairs.filter((pair) => STORED_URI_OPTIONS.has(pair.key))
  const base = `${parts.srv ? 'mongodb+srv' : 'mongodb'}://${hostList}${parts.rawPath}`
  if (kept.length === 0) return base
  return `${parts.rawPath === '' ? `${base}/` : base}?${kept.map((pair) => pair.raw).join('&')}`
}

type ParsedUri = Extract<ParseUriResult, { ok: true }>

function parseOrThrow(parts: UriParts, ignoreUnsupported: boolean): ParsedUri {
  const hosts = parseHosts(parts)
  const { options } = parts
  if (!ignoreUnsupported) {
    const unsupported = unsupportedOptions(parts)
    if (unsupported.length > 0) {
      throw new UriError(URI_ERROR_CODES.unsupportedOption, unsupported.join(', '))
    }
  }

  const { username, password } = credentialsOf(parts)
  const clientName = options.get(CLIENT_CONNECTION_NAME)?.trim().slice(0, MAX_CLIENT_NAME)
  const config: ParsedUriConfig = {
    name: clientName || (hosts[0]?.host ?? ''),
    ...defaultConnectionFields()
  }

  // Authentication.
  config.auth = authFromParts(parts, username)
  const { mechanism } = config.auth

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

  // A `uri` connection keeps only the options of STORED_URI_OPTIONS: credentials, TLS,
  // authentication and read preference are in the structured settings now.
  if (parts.srv) {
    config.kind = 'uri'
    config.hosts = []
    config.uri = storedUriOf(parts, parts.hostList)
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
    config.uri = storedUriOf(parts, formatHostList(hosts))
  }

  const secrets: ConnectionSecrets = {}
  if (password !== undefined && password !== '' && usesPassword(config.auth)) {
    secrets.password = password
  }
  const sessionToken = parseMechanismProperties(options.get('authmechanismproperties')).get(
    'AWS_SESSION_TOKEN'
  )
  if (sessionToken && usesSessionToken(config.auth)) secrets.awsSessionToken = sessionToken
  const tlsPassword = options.get('tlscertificatekeyfilepassword')
  if (tlsPassword) secrets.tlsKeyPassphrase = tlsPassword
  return { ok: true, config, secrets }
}

/** Option names of a connection string (decoded, lower case); null if it cannot be read. */
export function uriOptionNames(uri: string): string[] | null {
  try {
    return [...splitUri(uri).options.keys()]
  } catch {
    return null
  }
}

/**
 * Options a saved `uri` connection must not carry in its connection string (everything
 * outside `STORED_URI_OPTIONS`: files, secrets, authentication, TLS checks, proxies…).
 * Null if the string cannot be read.
 */
export function disallowedStoredUriOptions(uri: string): string[] | null {
  const names = uriOptionNames(uri)
  return names === null ? null : names.filter((key) => !STORED_URI_OPTIONS.has(key))
}

/**
 * The connection string without user info and with only `STORED_URI_OPTIONS` (what a user
 * who is not an admin may see in server mode). Null if it cannot be read.
 */
export function storedUriOnly(uri: string): string | null {
  try {
    const parts = splitUri(uri)
    return storedUriOf(parts, parts.hostList)
  } catch {
    return null
  }
}

/**
 * The authentication a connection really uses: the structured settings, or what the
 * connection string asks for when it names a mechanism (saved before connection strings
 * were limited to `STORED_URI_OPTIONS`). Used by checks such as `usesAmbientIdentity`.
 */
export function effectiveAuth(config: Pick<ConnectionConfig, 'kind' | 'uri' | 'auth'>): AuthConfig {
  if (config.kind !== 'uri' || !config.uri) return config.auth
  try {
    const parts = splitUri(config.uri)
    if (!parts.options.has('authmechanism')) return config.auth
    const username = credentialsOf(parts).username ?? config.auth.username
    const auth = authFromParts(parts, username)
    return auth.mechanism === 'none' ? config.auth : auth
  } catch {
    return config.auth
  }
}

type UriConfigFields = Pick<ConnectionConfig, 'kind' | 'uri' | 'auth' | 'tls'>

export interface LiftedUriConfig<T extends UriConfigFields> {
  config: T
  /** Credentials and secret options found in the string (never stored with it). */
  secrets: ConnectionSecrets
  /** Options that have no structured equivalent and are not kept: dropped from the string. */
  unsupported: string[]
}

/**
 * Moves the options of a `uri` connection's string into the structured settings and the
 * secrets, and keeps only `STORED_URI_OPTIONS` in the string. The result connects like the
 * string did before (the driver gives the structured options precedence):
 *
 * - user info in the string: its authentication wins (user name to `auth`, password to the
 *   secrets); otherwise `authMechanism` applies when the settings say *none* or *DEFAULT*;
 * - TLS stays on or off as configured; certificate and host name checks are off if either
 *   side turns them off; CA and certificate files come from the settings, else the string;
 * - `tlsCertificateKeyFilePassword` and the AWS session token become secrets;
 * - `readPreference` and `authSource` follow the settings, which always override them.
 *
 * Anything else outside `STORED_URI_OPTIONS` is listed in `unsupported` and dropped. Not a
 * `uri` connection, or a string that cannot be read: returned unchanged.
 */
export function liftUriOptions<T extends UriConfigFields>(config: T): LiftedUriConfig<T> {
  const unchanged: LiftedUriConfig<T> = { config, secrets: {}, unsupported: [] }
  if (config.kind !== 'uri' || !config.uri) return unchanged
  let parts: UriParts
  try {
    parts = splitUri(config.uri)
  } catch {
    return unchanged
  }
  const next = structuredClone(config)
  next.uri = storedUriOf(parts, parts.hostList)
  const unsupported = unsupportedOptions(parts)
  let parsed: ParsedUri
  try {
    parsed = parseOrThrow(parts, true)
  } catch {
    // Invalid values: nothing can be mapped, every option outside the list is dropped.
    const dropped = [...parts.options.keys()].filter(
      (key) => !STORED_URI_OPTIONS.has(key) && !isClientOption(key)
    )
    return { config: next, secrets: {}, unsupported: dropped }
  }
  const { options } = parts
  const secrets: ConnectionSecrets = {}

  // Authentication.
  const credentials = credentialsOf(parts)
  if (credentials.username !== undefined) {
    next.auth = parsed.config.auth
    if (parsed.secrets.password !== undefined) secrets.password = parsed.secrets.password
  } else if (options.has('authmechanism')) {
    const current = config.auth
    if (current.mechanism === 'none') {
      if (parsed.config.auth.mechanism !== 'none') next.auth = parsed.config.auth
    } else if (current.mechanism === 'DEFAULT') {
      const auth = authFromParts(parts, current.username)
      if (auth.mechanism !== 'none') {
        if (isPasswordMechanism(auth.mechanism) && current.authSource) {
          auth.authSource = current.authSource
        } else if (isPasswordMechanism(auth.mechanism)) {
          delete auth.authSource
        }
        next.auth = normalizeAuth(auth)
      }
    }
  }
  const token = parseMechanismProperties(options.get('authmechanismproperties')).get(
    'AWS_SESSION_TOKEN'
  )
  if (token && usesSessionToken(next.auth)) secrets.awsSessionToken = token

  // TLS.
  const fromUri = parsed.config.tls
  const tls = { ...next.tls }
  if (fromUri.allowInvalidCertificates) tls.allowInvalidCertificates = true
  if (fromUri.allowInvalidHostnames) tls.allowInvalidHostnames = true
  if (tls.caFile === undefined && fromUri.caFile !== undefined) tls.caFile = fromUri.caFile
  if (tls.certificateFile === undefined && fromUri.certificateFile !== undefined) {
    tls.certificateFile = fromUri.certificateFile
    delete tls.keyFile
  }
  next.tls = tls
  if (parsed.secrets.tlsKeyPassphrase !== undefined) {
    secrets.tlsKeyPassphrase = parsed.secrets.tlsKeyPassphrase
  }
  return { config: next, secrets, unsupported }
}
