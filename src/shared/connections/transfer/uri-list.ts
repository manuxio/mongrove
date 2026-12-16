/**
 * Lists of connection strings, one per line (features/connection-import-export.md).
 */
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
): { ok: true; entry: ParsedEntry } | { ok: false; code: string } {
  const result = parseConnectionUri(uri)
  if (!result.ok) return { ok: false, code: result.code }
  const config = { ...result.config }
  if (name !== undefined && name !== '') config.name = name.slice(0, 200)
  const secrets: ConnectionSecrets = { ...result.secrets }
  const warnings: ImportWarning[] = []
  if (secrets.password !== undefined || secrets.tlsKeyPassphrase !== undefined) {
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
      problems.push({ code: parsed.code, line: i + 1 })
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

/**
 * The connection string of a configuration. The user name is always written (it is not a
 * secret); `password` only when given (explicit opt-in). Never key passphrases or SSH
 * secrets; SSH settings cannot be expressed in a URI.
 */
export function buildConnectionUri(config: ConnectionConfig, password?: string): string {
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

  const hasUser = config.auth.mechanism !== 'none' && !!config.auth.username
  if (hasUser) {
    options.push(['authSource', config.auth.authSource || DEFAULT_AUTH_SOURCE])
    if (config.auth.mechanism !== 'DEFAULT') options.push(['authMechanism', config.auth.mechanism])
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

  if (hasUser && config.auth.username) {
    const user = encodeURIComponent(config.auth.username)
    const info = password ? `${user}:${encodeURIComponent(password)}` : user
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
 * `passwordOf` returns the password to write (credentials opt-in) or undefined.
 */
export function buildUriList(
  configs: readonly ConnectionConfig[],
  passwordOf: (config: ConnectionConfig) => string | undefined = () => undefined
): string {
  return configs
    .map(
      (config) =>
        `# ${commentName(config.name)}\n${buildConnectionUri(config, passwordOf(config))}\n`
    )
    .join('\n')
}
