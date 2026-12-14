/**
 * Pure parser for mongodb:// and mongodb+srv:// connection strings. Runs in main and in the
 * renderer, so it uses no Node API. Multi-host URIs are not valid WHATWG URLs, so the string is
 * split by hand following the MongoDB connection string specification.
 */
import {
  READ_PREFERENCE_MODES,
  type AuthMechanism,
  type ConnectionConfig,
  type ConnectionSecrets,
  type HostPort,
  type ReadPreferenceMode
} from '../types/connection'
import { DEFAULT_MONGO_PORT, defaultConnectionFields } from './defaults'
import { formatHostList } from './hosts'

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
  if (upper === 'DEFAULT' || upper === 'SCRAM-SHA-256' || upper === 'SCRAM-SHA-1') {
    return hasUser ? upper : 'none'
  }
  throw new UriError(URI_ERROR_CODES.unsupportedAuthMechanism)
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
  config.auth = { mechanism }
  if (mechanism !== 'none' && username !== undefined) {
    config.auth.username = username
    const authSource = options.get('authsource') || parts.database
    if (authSource) config.auth.authSource = authSource
  }

  // TLS.
  const tls = optionalBoolean(options, 'tls')
  const ssl = optionalBoolean(options, 'ssl')
  if (tls !== undefined && ssl !== undefined && tls !== ssl) {
    throw new UriError(URI_ERROR_CODES.invalidOption)
  }
  const insecure = optionalBoolean(options, 'tlsinsecure') ?? false
  config.tls = {
    enabled: tls ?? ssl ?? parts.srv,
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
  if (password !== undefined && password !== '' && mechanism !== 'none') {
    secrets.password = password
  }
  const tlsPassword = options.get('tlscertificatekeyfilepassword')
  if (tlsPassword) secrets.tlsKeyPassphrase = tlsPassword

  // Keep the URI free of the key file password too.
  if (config.uri && tlsPassword !== undefined) {
    config.uri = removeOption(config.uri, 'tlscertificatekeyfilepassword')
  }
  return { ok: true, config, secrets }
}

function removeOption(uri: string, lowerKey: string): string {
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
