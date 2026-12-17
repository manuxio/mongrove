/**
 * Lists of connection strings, one per line (features/connection-import-export.md).
 */
import {
  DEFAULT_KERBEROS_SERVICE,
  EXTERNAL_AUTH_SOURCE,
  allowsUsername,
  isPasswordMechanism,
  usesPassword,
  usesSessionToken
} from '../auth-mechanisms'
import { DEFAULT_AUTH_SOURCE } from '../defaults'
import { formatHostList } from '../hosts'
import { parseConnectionUri, stripUriCredentials } from '../uri'
import type { ConnectionConfig, ConnectionSecrets } from '../../types/connection'
import type { ImportProblem, ImportWarning } from '../../types/connection-transfer'
import { MAX_IMPORT_CONNECTIONS } from '../../types/connection-transfer'
import {
  TRANSFER_ERROR_CODES,
  TransferError,
  addWarning,
  missingSecretWarnings,
  stripBom,
  type ParsedEntry,
  type ParsedImport
} from './common'

/** URI options (lower case) that a direct or replica set connection keeps. */
const KEPT_OPTIONS = new Set([
  'replicaset',
  'authsource',
  'authmechanism',
  'authmechanismproperties',
  'tls',
  'ssl',
  'tlsinsecure',
  'tlsallowinvalidcertificates',
  'tlsallowinvalidhostnames',
  'tlscafile',
  'tlscertificatekeyfile',
  'tlscertificatekeyfilepassword',
  'readpreference',
  'directconnection'
])

const SCHEME = /mongodb(?:\+srv)?:\/\//i

/** Option names of a URI, as written (no values). */
function optionNames(uri: string): string[] {
  const q = uri.indexOf('?')
  if (q === -1) return []
  return uri
    .slice(q + 1)
    .split('&')
    .filter((pair) => pair !== '')
    .map((pair) => {
      const eq = pair.indexOf('=')
      const key = eq === -1 ? pair : pair.slice(0, eq)
      try {
        return decodeURIComponent(key)
      } catch {
        return key
      }
    })
}

/** Splits `name <uri>` (whitespace, `=` or `,` between them); name undefined if none. */
function splitLine(line: string): { name?: string; uri: string } | null {
  const match = SCHEME.exec(line)
  if (!match) return null
  const uri = line.slice(match.index).trim()
  const prefix = line
    .slice(0, match.index)
    .replace(/[\s=,;:]+$/, '')
    .trim()
  return prefix === '' ? { uri } : { name: prefix, uri }
}

/** Parses one connection string into an import entry, or the parser's error code. */
export function parseUriEntry(
  uri: string,
  name?: string
): { ok: true; entry: ParsedEntry } | { ok: false; code: string; detail?: string } {
  const result = parseConnectionUri(uri)
  if (!result.ok) {
    return result.detail === undefined
      ? { ok: false, code: result.code }
      : { ok: false, code: result.code, detail: result.detail }
  }
  const config = { ...result.config }
  if (name !== undefined && name !== '') config.name = name.slice(0, 200)
  const secrets: ConnectionSecrets = { ...result.secrets }
  const warnings: ImportWarning[] = []
  if (
    secrets.password !== undefined ||
    secrets.tlsKeyPassphrase !== undefined ||
    secrets.awsSessionToken !== undefined
  ) {
    warnings.push({ code: 'passwordIncluded' })
  }
  if (config.kind !== 'uri') {
    const dropped = optionNames(uri).filter((key) => !KEPT_OPTIONS.has(key.toLowerCase()))
    if (dropped.length > 0) {
      addWarning(warnings, { code: 'unsupportedOption', detail: [...new Set(dropped)].join(', ') })
    }
  }
  warnings.push(...missingSecretWarnings(config, secrets))
  return { ok: true, entry: { config, secrets, warnings } }
}

/**
 * Parses a list of connection strings: one per line, blank lines and `#` comments ignored;
 * a comment right before a URI names it; `name uri` lines are accepted too.
 */
export function parseUriList(text: string): ParsedImport {
  const entries: ParsedEntry[] = []
  const problems: ImportProblem[] = []
  let pendingName: string | undefined
  const lines = stripBom(text).split(/\r\n|\r|\n/)
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (line === '') {
      pendingName = undefined
      return
    }
    if (line.startsWith('#')) {
      const comment = line.replace(/^#+/, '').trim()
      pendingName = comment === '' ? undefined : comment
      return
    }
    const split = splitLine(line)
    const name = split?.name ?? pendingName
    pendingName = undefined
    if (!split) {
      problems.push({ code: 'errors:uri.invalidScheme', line: i + 1 })
      return
    }
    const parsed = parseUriEntry(split.uri, name)
    if (!parsed.ok) {
      const problem: ImportProblem = { code: parsed.code, line: i + 1 }
      if (parsed.detail !== undefined) problem.detail = parsed.detail
      problems.push(problem)
      return
    }
    if (entries.length >= MAX_IMPORT_CONNECTIONS) {
      throw new TransferError(TRANSFER_ERROR_CODES.tooMany, 'Too many connections')
    }
    entries.push(parsed.entry)
  })
  return { format: 'uriList', entries, problems }
}

// --- Export -------------------------------------------------------------------------

/** Options of `uri`, lower-cased keys. */
function existingOptions(uri: string): Set<string> {
  return new Set(optionNames(uri).map((key) => key.toLowerCase()))
}

function isUploadRef(value: string | undefined): boolean {
  return value?.startsWith('upload:') === true
}

/** Secrets written into an exported connection string (explicit opt-in only). */
export type ExportCredentials = Pick<ConnectionSecrets, 'password' | 'awsSessionToken'>

/** `authMechanismProperties` of a configuration, without secrets unless given. */
function mechanismProperties(config: ConnectionConfig, sessionToken?: string): string[] {
  const { auth } = config
  const props: string[] = []
  if (auth.mechanism === 'GSSAPI') {
    const k = auth.kerberos
    if (k?.serviceName && k.serviceName !== DEFAULT_KERBEROS_SERVICE) {
      props.push(`SERVICE_NAME:${k.serviceName}`)
    }
    if (k?.serviceRealm) props.push(`SERVICE_REALM:${k.serviceRealm}`)
    if (k?.canonicalizeHostName && k.canonicalizeHostName !== 'none') {
      props.push(`CANONICALIZE_HOST_NAME:${k.canonicalizeHostName}`)
    }
  } else if (auth.mechanism === 'MONGODB-OIDC' && auth.oidc?.flow === 'machine') {
    if (auth.oidc.environment) props.push(`ENVIRONMENT:${auth.oidc.environment}`)
    if (auth.oidc.tokenResource) props.push(`TOKEN_RESOURCE:${auth.oidc.tokenResource}`)
  } else if (usesSessionToken(auth) && sessionToken) {
    props.push(`AWS_SESSION_TOKEN:${sessionToken}`)
  }
  return props
}

/**
 * The connection string of a configuration. The user name is always written (it is not a
 * secret); the password (or AWS secret key and session token) only when given (explicit
 * opt-in). Never key passphrases or SSH secrets; SSH settings cannot be expressed in a URI.
 */
export function buildConnectionUri(
  config: ConnectionConfig,
  credentials: ExportCredentials = {}
): string {
  let base: string
  let srv = false
  const options: [string, string][] = []
  if (config.kind === 'uri') {
    const stripped = config.uri ? stripUriCredentials(config.uri) : null
    base = stripped ?? 'mongodb://localhost/'
    srv = base.toLowerCase().startsWith('mongodb+srv://')
  } else if (config.kind === 'direct') {
    base = `mongodb://${formatHostList(config.hosts.slice(0, 1))}/`
    options.push(['directConnection', 'true'])
  } else {
    base = `mongodb://${formatHostList(config.hosts)}/`
    if (config.replicaSetName) options.push(['replicaSet', config.replicaSetName])
  }
  // A host list without path gets one, so that options can follow.
  const schemeEnd = base.indexOf('://') + 3
  if (!base.slice(schemeEnd).includes('/') && !base.includes('?')) base = `${base}/`

  const { auth } = config
  const user = allowsUsername(auth) ? auth.username : undefined
  if (isPasswordMechanism(auth.mechanism)) {
    if (user) {
      options.push(['authSource', auth.authSource || DEFAULT_AUTH_SOURCE])
      if (auth.mechanism !== 'DEFAULT') options.push(['authMechanism', auth.mechanism])
    }
  } else if (auth.mechanism !== 'none') {
    // PLAIN needs the source; the other mechanisms default to $external.
    if (auth.mechanism === 'PLAIN') options.push(['authSource', EXTERNAL_AUTH_SOURCE])
    options.push(['authMechanism', auth.mechanism])
    const props = mechanismProperties(config, credentials.awsSessionToken)
    if (props.length > 0) options.push(['authMechanismProperties', props.join(',')])
  }
  if (config.tls.enabled && !srv) options.push(['tls', 'true'])
  if (!config.tls.enabled && srv) options.push(['tls', 'false'])
  if (config.tls.enabled) {
    if (config.tls.allowInvalidCertificates) options.push(['tlsAllowInvalidCertificates', 'true'])
    if (config.tls.allowInvalidHostnames) options.push(['tlsAllowInvalidHostnames', 'true'])
    if (config.tls.caFile && !isUploadRef(config.tls.caFile)) {
      options.push(['tlsCAFile', config.tls.caFile])
    }
    if (
      config.tls.certificateFile &&
      !config.tls.keyFile &&
      !isUploadRef(config.tls.certificateFile)
    ) {
      options.push(['tlsCertificateKeyFile', config.tls.certificateFile])
    }
  }
  if (config.readPreference !== 'primary') options.push(['readPreference', config.readPreference])

  const present = existingOptions(base)
  const added = options
    .filter(([key]) => !present.has(key.toLowerCase()))
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
  let uri = base
  if (added.length > 0) uri += `${base.includes('?') ? '&' : '?'}${added.join('&')}`

  if (user) {
    const password = usesPassword(auth) ? credentials.password : undefined
    const encoded = encodeURIComponent(user)
    const info = password ? `${encoded}:${encodeURIComponent(password)}` : encoded
    uri = `${uri.slice(0, schemeEnd)}${info}@${uri.slice(schemeEnd)}`
  }
  return uri
}

/** A comment-safe name (one line). */
function commentName(name: string): string {
  return name.replace(/[\r\n]+/g, ' ').trim()
}

/**
 * The text of a connection-string export: for each connection a `# name` line and its URI.
 * `credentialsOf` returns the secrets to write (credentials opt-in); none by default.
 */
export function buildUriList(
  configs: readonly ConnectionConfig[],
  credentialsOf: (config: ConnectionConfig) => ExportCredentials = () => ({})
): string {
  return configs
    .map(
      (config) =>
        `# ${commentName(config.name)}\n${buildConnectionUri(config, credentialsOf(config))}\n`
    )
    .join('\n')
}
