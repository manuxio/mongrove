/**
 * Best-effort reader of a Studio 3T connection export (features/connection-import-export.md).
 *
 * The format is not documented, so the reader is tolerant: it looks for connection-like
 * objects anywhere in the JSON, matches keys case-insensitively ignoring `_` and `-`, and
 * accepts flat keys as well as nested auth / ssl / ssh sections. Passwords and passphrases
 * (encrypted by Studio 3T) are never imported.
 */
import { DEFAULT_MONGO_PORT, DEFAULT_SSH_PORT, defaultConnectionFields } from '../defaults'
import { formatHostList } from '../hosts'
import { parseConnectionUri } from '../uri'
import { ConnectionValidationError } from '../validate'
import {
  READ_PREFERENCE_MODES,
  type AuthMechanism,
  type HostPort,
  type ReadPreferenceMode
} from '../../types/connection'
import {
  MAX_IMPORT_CONNECTIONS,
  type ImportProblem,
  type ImportWarning
} from '../../types/connection-transfer'
import {
  TRANSFER_ERROR_CODES,
  TransferError,
  addWarning,
  missingSecretWarnings,
  type ImportedConfig,
  type ParsedEntry,
  type ParsedImport
} from './common'
import { validateImportedConfig } from './mongrove-file'

type Obj = Record<string, unknown>

const MAX_DEPTH = 8

const KEYS = {
  name: ['connectionname', 'name', 'alias', 'label', 'title'],
  folder: ['folder', 'foldername', 'group', 'groupname'],
  uri: ['connectionstring', 'uri', 'url', 'mongouri', 'connectionuri'],
  type: ['connectiontype', 'type', 'mode', 'servertype'],
  host: ['servername', 'serverhost', 'host', 'hostname', 'address', 'server'],
  port: ['serverport', 'port'],
  members: ['members', 'replicasetmembers', 'hosts', 'servers', 'seeds', 'seedlist', 'hostlist'],
  srv: ['srv', 'usesrv', 'srvrecord', 'dnsseedlist', 'issrv'],
  replicaSet: ['replicasetname', 'replicaset', 'rsname', 'setname'],
  authSection: ['authentication', 'auth', 'credentials', 'authsettings', 'authoptions'],
  authMode: [
    'authenticationmode',
    'authmode',
    'authmechanism',
    'mechanism',
    'authtype',
    'authenticationmechanism',
    'authenticationtype'
  ],
  user: ['username', 'user', 'login', 'authuser'],
  authDb: ['authdatabase', 'authdb', 'authsource', 'authenticationdatabase'],
  sslSection: ['ssl', 'tls', 'ssloptions', 'tlsoptions', 'sslsettings', 'tlssettings'],
  sslEnabled: ['sslenabled', 'usessl', 'tlsenabled', 'usetls', 'enabled', 'ssl', 'tls'],
  invalidHostnames: [
    'allowinvalidhostnames',
    'sslallowinvalidhostnames',
    'tlsallowinvalidhostnames',
    'invalidhostnameallowed',
    'allowinvalidhostname'
  ],
  invalidCertificates: [
    'allowinvalidcertificates',
    'sslallowinvalidcertificates',
    'tlsallowinvalidcertificates',
    'acceptanycertificate',
    'trustallcertificates',
    'allowinvalidcertificate'
  ],
  caFile: [
    'cafile',
    'sslcafile',
    'tlscafile',
    'rootcafile',
    'cacertificatefile',
    'certificateauthorityfile'
  ],
  certFile: [
    'clientcertificatefile',
    'sslpemkeyfile',
    'pemkeyfile',
    'certificatekeyfile',
    'tlscertificatekeyfile',
    'clientcertfile',
    'clientcertificate'
  ],
  keyFile: ['clientkeyfile', 'sslkeyfile', 'tlskeyfile'],
  certPassphrase: [
    'pemkeypassword',
    'sslpemkeypassword',
    'clientcertificatepassword',
    'certificatekeyfilepassword',
    'clientkeypassword',
    'pempassphrase',
    'keypassphrase'
  ],
  sshSection: ['ssh', 'sshtunnel', 'sshsettings', 'sshoptions', 'sshconfig'],
  sshEnabled: ['sshtunnelenabled', 'sshenabled', 'usessh', 'usesshtunnel', 'enabled'],
  sshHost: ['sshaddress', 'sshhost', 'sshserver', 'sshhostname', 'host', 'address', 'hostname'],
  sshPort: ['sshport', 'port'],
  sshUser: ['sshuser', 'sshusername', 'user', 'username'],
  sshAuth: ['sshauthmode', 'sshauthmethod', 'sshauthtype', 'authmode', 'authmethod', 'authtype'],
  sshKey: [
    'sshprivatekeyfile',
    'sshkeyfile',
    'privatekeyfile',
    'privatekey',
    'identityfile',
    'keyfile'
  ],
  sshPassphrase: ['sshpassphrase', 'passphrase', 'privatekeypassphrase', 'sshkeypassphrase'],
  readPreference: ['readpreference', 'readpref']
} as const

const CONTAINER_KEYS = ['connections', 'connectionlist', 'children', 'items', 'entries']

function norm(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The first value under one of `aliases` (normalised keys), skipping null/undefined. */
function pick(obj: Obj, aliases: readonly string[]): unknown {
  const byKey = new Map<string, unknown>()
  for (const [key, value] of Object.entries(obj)) {
    const k = norm(key)
    if (!byKey.has(k) && value !== null && value !== undefined) byKey.set(k, value)
  }
  for (const alias of aliases) {
    if (byKey.has(alias)) return byKey.get(alias)
  }
  return undefined
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() === '' ? undefined : value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function flag(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase()
    if (['true', 'yes', 'on', '1', 'enabled'].includes(v)) return true
    if (['false', 'no', 'off', '0', 'disabled', 'none', ''].includes(v)) return false
  }
  return undefined
}

function portOf(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : undefined
}

/** A nested section (object) under one of `aliases`, else the object itself (flat keys). */
function section(obj: Obj, aliases: readonly string[]): { obj: Obj; nested: boolean } {
  const value = pick(obj, aliases)
  return isObj(value) ? { obj: value, nested: true } : { obj, nested: false }
}

/** `host:port`, `[v6]:port` or an object with host and port keys. */
function hostOf(value: unknown): HostPort | undefined {
  if (typeof value === 'string') {
    const raw = value.trim()
    if (raw === '') return undefined
    const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(raw)
    if (v6?.[1]) return { host: v6[1], port: portOf(v6[2]) ?? DEFAULT_MONGO_PORT }
    const colon = raw.lastIndexOf(':')
    if (colon > 0 && raw.indexOf(':') === colon) {
      const port = portOf(raw.slice(colon + 1))
      if (port !== undefined) return { host: raw.slice(0, colon), port }
    }
    return { host: raw, port: DEFAULT_MONGO_PORT }
  }
  if (isObj(value)) {
    const host = text(pick(value, KEYS.host))
    if (!host) return undefined
    return { host, port: portOf(pick(value, KEYS.port)) ?? DEFAULT_MONGO_PORT }
  }
  return undefined
}

function membersOf(obj: Obj): HostPort[] {
  const list = pick(obj, KEYS.members)
  const items = Array.isArray(list) ? list : typeof list === 'string' ? list.split(',') : []
  return items.map(hostOf).filter((h): h is HostPort => h !== undefined)
}

/**
 * A connection string or a member list, or a host together with a name or a port (a bare
 * `host` alone is too common in other objects, such as an SSH section).
 */
function looksLikeConnection(obj: Obj): boolean {
  if (typeof pick(obj, KEYS.uri) === 'string' || membersOf(obj).length > 0) return true
  const host = pick(obj, KEYS.host)
  if (typeof host !== 'string' && !isObj(host)) return false
  return text(pick(obj, KEYS.name)) !== undefined || pick(obj, KEYS.port) !== undefined
}

interface Found {
  obj: Obj
  folder?: string
}

/** Connection-like objects anywhere in the document; folders give their name as group. */
function collect(node: unknown, folder: string | undefined, depth: number, out: Found[]): void {
  if (depth > MAX_DEPTH || out.length > MAX_IMPORT_CONNECTIONS) return
  if (Array.isArray(node)) {
    for (const item of node) collect(item, folder, depth + 1, out)
    return
  }
  if (!isObj(node)) return
  if (looksLikeConnection(node)) {
    out.push(folder === undefined ? { obj: node } : { obj: node, folder })
    return
  }
  // A folder: an object with a name and a list of children.
  const container = Object.entries(node).find(
    ([key, value]) => CONTAINER_KEYS.includes(norm(key)) && Array.isArray(value)
  )
  const name = text(pick(node, KEYS.name)) ?? text(pick(node, KEYS.folder))
  const childFolder = container && name !== undefined && depth > 0 ? name : folder
  for (const value of Object.values(node)) {
    if (typeof value === 'object' && value !== null) collect(value, childFolder, depth + 1, out)
  }
}

function mechanismOf(raw: unknown, hasUser: boolean, warnings: ImportWarning[]): AuthMechanism {
  const original = text(raw)
  if (original === undefined) return hasUser ? 'DEFAULT' : 'none'
  const v = norm(original)
  if (['none', 'noauth', 'noauthentication', 'false', 'disabled', 'off'].includes(v)) return 'none'
  if (v === 'scramsha1') return hasUser ? 'SCRAM-SHA-1' : 'none'
  if (v === 'scramsha256') return hasUser ? 'SCRAM-SHA-256' : 'none'
  if (
    [
      'basic',
      'default',
      'scram',
      'userpassword',
      'legacy',
      'mongodbcr',
      'basicauth',
      'password',
      'standard',
      'usernamepassword'
    ].includes(v)
  ) {
    return hasUser ? 'DEFAULT' : 'none'
  }
  addWarning(warnings, { code: 'unsupportedAuth', detail: original })
  return 'none'
}

function readPreferenceOf(raw: unknown, warnings: ImportWarning[]): ReadPreferenceMode {
  const original = text(raw)
  if (original === undefined) return 'primary'
  const mode = READ_PREFERENCE_MODES.find((m) => m.toLowerCase() === norm(original))
  if (mode) return mode
  addWarning(warnings, { code: 'unsupportedOption', detail: `readPreference=${original}` })
  return 'primary'
}

type Kind = 'direct' | 'replicaSet' | 'srv' | 'auto'

function kindOf(raw: unknown): Kind {
  const v = norm(text(raw) ?? '')
  if (v.includes('replica')) return 'replicaSet'
  if (v.includes('srv') || v.includes('dns')) return 'srv'
  if (v.includes('direct') || v.includes('standalone') || v.includes('single')) return 'direct'
  return 'auto'
}

/** Reads one connection object; throws `ConnectionValidationError` or returns a problem code. */
function readConnection(found: Found): ParsedEntry | { problem: string; detail?: string } {
  const { obj } = found
  const warnings: ImportWarning[] = []
  let config: ImportedConfig = { name: '', ...defaultConnectionFields() }

  // Target: connection string, or host(s).
  const uriText = text(pick(obj, KEYS.uri))
  const uriParsed = uriText !== undefined ? parseConnectionUri(uriText) : undefined
  const kind = kindOf(pick(obj, KEYS.type))
  const srvFlag = flag(pick(obj, KEYS.srv)) === true || kind === 'srv'
  const replicaSet = text(pick(obj, KEYS.replicaSet))
  const single = hostOf(pick(obj, KEYS.host))
  const singlePort = portOf(pick(obj, KEYS.port))
  if (single && singlePort !== undefined) single.port = singlePort
  const members = membersOf(obj)
  const seeds = members.length > 0 ? members : single ? [single] : []

  if (uriParsed?.ok) {
    config = { ...uriParsed.config }
  } else if (srvFlag && seeds[0]) {
    config.kind = 'uri'
    config.hosts = []
    config.uri = `mongodb+srv://${seeds[0].host}/`
    config.tls.enabled = true
  } else if (seeds.length > 0 && (kind === 'replicaSet' || replicaSet !== undefined)) {
    config.kind = 'replicaSet'
    config.hosts = seeds
  } else if (seeds.length > 1 && kind !== 'direct') {
    config.kind = 'uri'
    config.hosts = []
    config.uri = `mongodb://${formatHostList(seeds)}/`
  } else if (seeds[0]) {
    config.kind = 'direct'
    config.hosts = [seeds[0]]
  } else {
    if (uriParsed && !uriParsed.ok) {
      return uriParsed.detail === undefined
        ? { problem: uriParsed.code }
        : { problem: uriParsed.code, detail: uriParsed.detail }
    }
    return { problem: TRANSFER_ERROR_CODES.noHost }
  }
  if (replicaSet !== undefined) config.replicaSetName = replicaSet
  if (config.kind === 'replicaSet' && !config.replicaSetName) {
    // A replica set without a name cannot be saved as one: keep the seed list as a URI.
    config.kind = 'uri'
    config.uri = `mongodb://${formatHostList(config.hosts)}/`
    config.hosts = []
  }

  const name = text(pick(obj, KEYS.name))
  config.name = (name ?? config.name ?? seeds[0]?.host ?? '').slice(0, 200)
  if (config.name === '') config.name = seeds[0]?.host ?? 'localhost'
  const group = found.folder ?? text(pick(obj, KEYS.folder))
  if (group !== undefined) config.group = group.slice(0, 200)

  // Authentication (never the password).
  const auth = section(obj, KEYS.authSection)
  const user =
    text(pick(auth.obj, KEYS.user)) ?? (auth.nested ? text(pick(obj, KEYS.user)) : undefined)
  // Inside an auth section, plain `mode` / `type` / `method` name the mechanism too.
  const modeRaw = pick(
    auth.obj,
    auth.nested ? [...KEYS.authMode, 'mode', 'type', 'method'] : KEYS.authMode
  )
  if (user !== undefined || modeRaw !== undefined || !uriParsed?.ok) {
    const mechanism = mechanismOf(modeRaw, user !== undefined, warnings)
    if (mechanism === 'none') {
      config.auth = { mechanism: 'none' }
    } else if (user !== undefined) {
      config.auth = { mechanism, username: user }
      const authDb = text(pick(auth.obj, KEYS.authDb))
      if (authDb !== undefined) config.auth.authSource = authDb
    }
  }

  // TLS (paths kept; passphrases never).
  const sslValue = pick(obj, KEYS.sslSection)
  const ssl = section(obj, KEYS.sslSection)
  const sslEnabled = ssl.nested
    ? (flag(pick(ssl.obj, KEYS.sslEnabled)) ?? true)
    : (flag(sslValue) ??
      flag(
        pick(
          obj,
          KEYS.sslEnabled.filter((a) => a !== 'enabled')
        )
      ))
  if (sslEnabled !== undefined) config.tls.enabled = sslEnabled
  const invalidHostnames = flag(pick(ssl.obj, KEYS.invalidHostnames))
  const invalidCertificates = flag(pick(ssl.obj, KEYS.invalidCertificates))
  if (invalidHostnames !== undefined) config.tls.allowInvalidHostnames = invalidHostnames
  if (invalidCertificates !== undefined) {
    config.tls.allowInvalidCertificates = invalidCertificates
  }
  const caFile = text(pick(ssl.obj, KEYS.caFile))
  const certFile = text(pick(ssl.obj, KEYS.certFile))
  const keyFile = text(pick(ssl.obj, KEYS.keyFile))
  if (caFile !== undefined) config.tls.caFile = caFile
  if (certFile !== undefined) {
    config.tls.certificateFile = certFile
    if (keyFile !== undefined && keyFile !== certFile) config.tls.keyFile = keyFile
  }
  if (text(pick(ssl.obj, KEYS.certPassphrase)) !== undefined) {
    addWarning(warnings, { code: 'tlsPassphraseMissing' })
  }

  // SSH tunnel (passwords and passphrases never).
  const ssh = section(obj, KEYS.sshSection)
  const sshValue = pick(obj, KEYS.sshSection)
  // Flat keys must say "ssh" (a flat `host` or `user` belongs to the connection itself).
  const flatSsh = (alias: string): boolean =>
    alias.startsWith('ssh') || alias === 'privatekeyfile' || alias === 'identityfile'
  const sshField = (aliases: readonly string[]): unknown =>
    ssh.nested ? pick(ssh.obj, aliases) : pick(obj, aliases.filter(flatSsh))
  const sshHost = text(sshField(KEYS.sshHost))
  const sshEnabled =
    (ssh.nested ? flag(pick(ssh.obj, KEYS.sshEnabled)) : flag(sshValue)) ??
    flag(
      pick(
        obj,
        KEYS.sshEnabled.filter((a) => a !== 'enabled')
      )
    ) ??
    sshHost !== undefined
  if (sshEnabled && sshHost !== undefined) {
    const keyPath = text(sshField(KEYS.sshKey))
    const method = norm(text(sshField(KEYS.sshAuth)) ?? '')
    const byKey =
      method.includes('key') || method.includes('cert') || (method === '' && keyPath !== undefined)
    config.ssh = {
      enabled: true,
      host: sshHost,
      port: portOf(sshField(KEYS.sshPort)) ?? DEFAULT_SSH_PORT,
      username: text(sshField(KEYS.sshUser)) ?? '',
      auth: byKey ? 'privateKey' : 'password'
    }
    if (keyPath !== undefined) config.ssh.privateKeyFile = keyPath
    if (byKey && text(sshField(KEYS.sshPassphrase)) !== undefined) {
      addWarning(warnings, { code: 'sshPassphraseMissing' })
    }
  }

  const readPreference = pick(obj, KEYS.readPreference)
  if (readPreference !== undefined) {
    config.readPreference = readPreferenceOf(readPreference, warnings)
  }

  try {
    const validated = validateImportedConfig(config)
    return {
      config: validated,
      secrets: {},
      warnings: [...warnings, ...missingSecretWarnings(validated, {})]
    }
  } catch (error) {
    if (error instanceof ConnectionValidationError) {
      return { problem: TRANSFER_ERROR_CODES.invalidEntry, detail: error.path }
    }
    throw error
  }
}

/** Reads an already decoded Studio 3T export. */
export function parseStudio3t(value: unknown): ParsedImport {
  const found: Found[] = []
  collect(value, undefined, 0, found)
  if (found.length > MAX_IMPORT_CONNECTIONS) {
    throw new TransferError(TRANSFER_ERROR_CODES.tooMany, 'Too many connections')
  }
  const entries: ParsedEntry[] = []
  const problems: ImportProblem[] = []
  found.forEach((item, i) => {
    const result = readConnection(item)
    if ('problem' in result) {
      const problem: ImportProblem = { code: result.problem, entry: i + 1 }
      if (result.detail !== undefined) problem.detail = result.detail
      problems.push(problem)
    } else {
      entries.push(result)
    }
  })
  return { format: 'studio3t', entries, problems }
}
