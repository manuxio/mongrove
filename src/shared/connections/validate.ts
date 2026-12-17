/**
 * Strict validation of connection data arriving from untrusted sources (IPC, files on disk).
 * Returns fresh objects that contain only the known fields.
 */
import {
  CONNECTION_COLORS,
  READ_PREFERENCE_MODES,
  WORKSPACE_COLOR_STYLES,
  WORKSPACE_TINT_MAX,
  WORKSPACE_TINT_MIN,
  type AuthConfig,
  type ConnectionConfig,
  type ConnectionKind,
  type ConnectionSecretsPatch,
  type Environment,
  type HostPort,
  type SecretName,
  type SshAuthMethod,
  type SshConfig,
  type TlsConfig,
  type WorkspaceColorConfig
} from '../types/connection'
import {
  MAX_MCP_DATABASES,
  MCP_LEVELS,
  defaultMcpSettings,
  type McpConnectionSettings
} from '../types/mcp'
import { describeUri, disallowedStoredUriOptions, liftUriOptions, uriHasPassword } from './uri'
import {
  AUTH_MECHANISMS,
  AWS_CREDENTIAL_SOURCES,
  KERBEROS_CANONICALIZATIONS,
  OIDC_ENVIRONMENTS,
  OIDC_FLOWS,
  allowsUsername,
  isPasswordMechanism,
  oidcNeedsTokenResource,
  requiresUsername
} from './auth-mechanisms'
import { isWorkspaceTintStrength, workspaceColorFromLegacy } from './appearance'
import { isWarningBarColor } from './warning-bar-color'

/** Thrown by the validators; `path` names the offending field. */
export class ConnectionValidationError extends Error {
  override readonly name = 'ConnectionValidationError'

  constructor(
    readonly path: string,
    reason: string
  ) {
    super(`${path}: ${reason}`)
  }
}

const KINDS: readonly ConnectionKind[] = ['direct', 'replicaSet', 'uri']
const ENVIRONMENTS: readonly Environment[] = ['production', 'test', 'development', 'none']
const SSH_AUTH: readonly SshAuthMethod[] = ['password', 'privateKey']
export const SECRET_NAMES: readonly SecretName[] = [
  'password',
  'tlsKeyPassphrase',
  'sshPassword',
  'sshPassphrase',
  'awsSessionToken'
]

const MAX_NAME = 200
const MAX_TEXT = 4000
const MAX_PATH = 4096
const MAX_SECRET = 16384
const MAX_HOSTS = 100
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const HOST_PATTERN = /^[^\s/,?#@[\]]+$/

type Obj = Record<string, unknown>

function fail(path: string, reason: string): never {
  throw new ConnectionValidationError(path, reason)
}

function object(value: unknown, path: string): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(path, 'must be an object')
  }
  return value as Obj
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'must be a boolean')
  return value
}

function str(value: unknown, path: string, max: number, required = false): string {
  if (typeof value !== 'string') fail(path, 'must be a string')
  if (value.length > max) fail(path, 'is too long')
  if (required && value.trim() === '') fail(path, 'must not be empty')
  return value
}

/** Optional non-empty string: undefined/null/'' → undefined. */
function optStr(value: unknown, path: string, max: number): string | undefined {
  if (value === undefined || value === null) return undefined
  const s = str(value, path, max)
  return s.trim() === '' ? undefined : s
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail(path, `must be one of ${allowed.join(', ')}`)
  }
  return value as T
}

function port(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) {
    fail(path, 'must be an integer between 1 and 65535')
  }
  return value
}

function isoDate(value: unknown, path: string): string {
  const s = str(value, path, 64, true)
  if (Number.isNaN(Date.parse(s))) fail(path, 'must be an ISO 8601 date')
  return s
}

function hostName(value: unknown, path: string): string {
  const host = str(value, path, 255, true).trim()
  if (!HOST_PATTERN.test(host) && !/^[0-9A-Fa-f:.]+$/.test(host)) fail(path, 'is not a host name')
  return host
}

function hosts(value: unknown, path: string): HostPort[] {
  if (!Array.isArray(value)) fail(path, 'must be an array')
  if (value.length > MAX_HOSTS) fail(path, 'has too many hosts')
  return value.map((item, i) => {
    const o = object(item, `${path}[${i}]`)
    return {
      host: hostName(o['host'], `${path}[${i}].host`),
      port: port(o['port'], `${path}[${i}].port`)
    }
  })
}

function kerberos(value: unknown): NonNullable<AuthConfig['kerberos']> | undefined {
  if (value === undefined || value === null) return undefined
  const o = object(value, 'auth.kerberos')
  const result: NonNullable<AuthConfig['kerberos']> = {}
  const serviceName = optStr(o['serviceName'], 'auth.kerberos.serviceName', MAX_NAME)
  const serviceRealm = optStr(o['serviceRealm'], 'auth.kerberos.serviceRealm', MAX_NAME)
  if (serviceName !== undefined) result.serviceName = serviceName.trim()
  if (serviceRealm !== undefined) result.serviceRealm = serviceRealm.trim()
  if (o['canonicalizeHostName'] !== undefined && o['canonicalizeHostName'] !== null) {
    const mode = oneOf(
      o['canonicalizeHostName'],
      KERBEROS_CANONICALIZATIONS,
      'auth.kerberos.canonicalizeHostName'
    )
    if (mode !== 'none') result.canonicalizeHostName = mode
  }
  return Object.keys(result).length > 0 ? result : undefined
}

function oidc(value: unknown): NonNullable<AuthConfig['oidc']> {
  const o = object(value, 'auth.oidc')
  const flow = oneOf(o['flow'], OIDC_FLOWS, 'auth.oidc.flow')
  if (flow === 'browser') {
    const result: NonNullable<AuthConfig['oidc']> = { flow }
    if (o['trustedEndpoint'] !== undefined && o['trustedEndpoint'] !== null) {
      if (bool(o['trustedEndpoint'], 'auth.oidc.trustedEndpoint')) result.trustedEndpoint = true
    }
    return result
  }
  const environment = oneOf(o['environment'], OIDC_ENVIRONMENTS, 'auth.oidc.environment')
  const result: NonNullable<AuthConfig['oidc']> = { flow, environment }
  const tokenResource = optStr(o['tokenResource'], 'auth.oidc.tokenResource', MAX_TEXT)
  if (oidcNeedsTokenResource(environment)) {
    if (tokenResource === undefined) fail('auth.oidc.tokenResource', 'is required')
    result.tokenResource = tokenResource.trim()
  }
  return result
}

function auth(value: unknown): AuthConfig {
  const o = object(value, 'auth')
  const mechanism = oneOf(o['mechanism'], AUTH_MECHANISMS, 'auth.mechanism')
  const result: AuthConfig = { mechanism }
  if (mechanism === 'none') {
    // Older files may keep a user name with "none": accepted and dropped.
    optStr(o['username'], 'auth.username', MAX_NAME * 5)
    return result
  }
  if (mechanism === 'MONGODB-AWS') {
    const aws = o['aws'] === undefined || o['aws'] === null ? {} : object(o['aws'], 'auth.aws')
    result.aws = {
      source:
        aws['source'] === undefined
          ? 'environment'
          : oneOf(aws['source'], AWS_CREDENTIAL_SOURCES, 'auth.aws.source')
    }
  }
  if (mechanism === 'MONGODB-OIDC') result.oidc = oidc(o['oidc'] ?? { flow: 'browser' })
  if (mechanism === 'GSSAPI') {
    const k = kerberos(o['kerberos'])
    if (k !== undefined) result.kerberos = k
  }
  const username = optStr(o['username'], 'auth.username', MAX_NAME * 5)
  const authSource = optStr(o['authSource'], 'auth.authSource', MAX_NAME)
  if (requiresUsername(result) && username === undefined) fail('auth.username', 'is required')
  if (username !== undefined && allowsUsername(result)) result.username = username
  if (authSource !== undefined && isPasswordMechanism(mechanism)) {
    result.authSource = authSource.trim()
  }
  return result
}

function tls(value: unknown): TlsConfig {
  const o = object(value, 'tls')
  const result: TlsConfig = {
    enabled: bool(o['enabled'], 'tls.enabled'),
    allowInvalidCertificates: bool(o['allowInvalidCertificates'], 'tls.allowInvalidCertificates'),
    allowInvalidHostnames: bool(o['allowInvalidHostnames'], 'tls.allowInvalidHostnames')
  }
  const caFile = optStr(o['caFile'], 'tls.caFile', MAX_PATH)
  const certificateFile = optStr(o['certificateFile'], 'tls.certificateFile', MAX_PATH)
  const keyFile = optStr(o['keyFile'], 'tls.keyFile', MAX_PATH)
  if (caFile !== undefined) result.caFile = caFile
  if (certificateFile !== undefined) result.certificateFile = certificateFile
  if (keyFile !== undefined) {
    if (certificateFile === undefined) fail('tls.keyFile', 'requires tls.certificateFile')
    result.keyFile = keyFile
  }
  return result
}

function ssh(value: unknown): SshConfig {
  const o = object(value, 'ssh')
  const enabled = bool(o['enabled'], 'ssh.enabled')
  const result: SshConfig = {
    enabled,
    host: str(o['host'], 'ssh.host', 255).trim(),
    port: port(o['port'], 'ssh.port'),
    username: str(o['username'], 'ssh.username', MAX_NAME),
    auth: oneOf(o['auth'], SSH_AUTH, 'ssh.auth')
  }
  const keyFile = optStr(o['privateKeyFile'], 'ssh.privateKeyFile', MAX_PATH)
  if (keyFile !== undefined) result.privateKeyFile = keyFile
  if (enabled) {
    hostName(result.host, 'ssh.host')
    if (result.username.trim() === '') fail('ssh.username', 'is required')
    if (result.auth === 'privateKey' && keyFile === undefined) {
      fail('ssh.privateKeyFile', 'is required')
    }
  }
  return result
}

/**
 * `appearance.workspaceColor`. Files written before it existed carry the `tintWorkspace`
 * boolean instead: true becomes a tint at the default strength, false or missing none.
 */
function workspaceColor(o: Record<string, unknown>): WorkspaceColorConfig {
  const raw = o['workspaceColor']
  if (raw === undefined) {
    if (o['tintWorkspace'] !== undefined) bool(o['tintWorkspace'], 'appearance.tintWorkspace')
    return workspaceColorFromLegacy(o['tintWorkspace'])
  }
  const w = object(raw, 'appearance.workspaceColor')
  const strength = w['strength']
  if (!isWorkspaceTintStrength(strength)) {
    fail(
      'appearance.workspaceColor.strength',
      `must be a whole number from ${WORKSPACE_TINT_MIN} to ${WORKSPACE_TINT_MAX}`
    )
  }
  return {
    style: oneOf(w['style'], WORKSPACE_COLOR_STYLES, 'appearance.workspaceColor.style'),
    strength
  }
}

function appearance(value: unknown): ConnectionConfig['appearance'] {
  const o = object(value, 'appearance')
  const bar = object(o['warningBar'], 'appearance.warningBar')
  const color = o['color']
  if (color !== null && !(CONNECTION_COLORS as readonly unknown[]).includes(color)) {
    fail('appearance.color', 'must be one of the palette colours or null')
  }
  // Absent in files written before the bar had its own colour: same as the environment.
  const barColor = o['warningBarColor'] === undefined ? 'environment' : o['warningBarColor']
  if (!isWarningBarColor(barColor)) {
    fail('appearance.warningBarColor', "must be 'environment', 'connection' or a palette colour")
  }
  return {
    environment: oneOf(o['environment'], ENVIRONMENTS, 'appearance.environment'),
    color: color as string | null,
    workspaceColor: workspaceColor(o),
    warningBar: {
      enabled: bool(bar['enabled'], 'appearance.warningBar.enabled'),
      title: str(bar['title'], 'appearance.warningBar.title', MAX_NAME),
      message: str(bar['message'], 'appearance.warningBar.message', MAX_TEXT)
    },
    warningBarColor: barColor,
    readOnlyByDefault: bool(o['readOnlyByDefault'], 'appearance.readOnlyByDefault'),
    typedConfirmation: bool(o['typedConfirmation'], 'appearance.typedConfirmation')
  }
}

const MAX_DATABASE_NAME = 64

/**
 * `mcp` (features/mcp-server.md): level, exposed databases, write confirmation and
 * `query_history`. Missing fields take the defaults (hidden, nothing selected, confirm
 * writes, no query history); production
 * connections always confirm writes.
 */
export function validateMcpSettings(
  value: unknown,
  environment: Environment,
  path = 'mcp'
): McpConnectionSettings {
  const o = object(value, path)
  const defaults = defaultMcpSettings()
  const level =
    o['level'] === undefined ? defaults.level : oneOf(o['level'], MCP_LEVELS, `${path}.level`)
  const scope = o['databases'] === undefined ? {} : object(o['databases'], `${path}.databases`)
  const mode =
    scope['mode'] === undefined
      ? defaults.databases.mode
      : oneOf(scope['mode'], ['all', 'selected'] as const, `${path}.databases.mode`)
  const rawNames = scope['names'] ?? []
  if (!Array.isArray(rawNames)) fail(`${path}.databases.names`, 'must be an array')
  if (rawNames.length > MAX_MCP_DATABASES) fail(`${path}.databases.names`, 'has too many names')
  const names = [
    ...new Set(
      rawNames.map((name, i) => {
        const db = str(name, `${path}.databases.names[${i}]`, MAX_DATABASE_NAME, true)
        if (/[/\\. "$\0]/.test(db)) fail(`${path}.databases.names[${i}]`, 'is not a database name')
        return db
      })
    )
  ].sort()
  const confirm =
    o['confirmWrites'] === undefined
      ? defaults.confirmWrites
      : bool(o['confirmWrites'], `${path}.confirmWrites`)
  // Configurations saved before the switch existed read as off.
  const queryHistory =
    o['queryHistory'] === undefined
      ? defaults.queryHistory
      : bool(o['queryHistory'], `${path}.queryHistory`)
  return {
    level,
    databases: { mode, names },
    confirmWrites: environment === 'production' ? true : confirm,
    queryHistory
  }
}

export interface ValidateConnectionOptions {
  /**
   * How the connection string of a `uri` connection is checked. By default (IPC requests) it
   * may only contain `STORED_URI_OPTIONS`. Data written before that rule (`load`: the saved
   * file; `import`: a Mongrove connections file) is first converted with `liftUriOptions`:
   * TLS and authentication options move to their settings (where the file rules apply), and
   * secrets found in the string are discarded, never kept. Other options are dropped with
   * `load` and refused with `import`.
   */
  legacyUri?: 'load' | 'import'
}

/** Validates a full `ConnectionConfig`; throws `ConnectionValidationError` if invalid. */
export function validateConnectionConfig(
  raw: unknown,
  options: ValidateConnectionOptions = {}
): ConnectionConfig {
  const o = object(raw, 'config')
  const id = str(o['id'], 'id', 128, true)
  if (!ID_PATTERN.test(id)) fail('id', 'has invalid characters')
  const kind = oneOf(o['kind'], KINDS, 'kind')
  const hostList = hosts(o['hosts'] ?? [], 'hosts')
  const config: ConnectionConfig = {
    id,
    name: str(o['name'], 'name', MAX_NAME, true).trim(),
    kind,
    hosts: hostList,
    auth: auth(o['auth']),
    tls: tls(o['tls']),
    ssh: ssh(o['ssh']),
    readPreference: oneOf(o['readPreference'], READ_PREFERENCE_MODES, 'readPreference'),
    appearance: appearance(o['appearance']),
    createdAt: isoDate(o['createdAt'], 'createdAt')
  }

  const group = optStr(o['group'], 'group', MAX_NAME)
  if (group !== undefined) config.group = group.trim()
  const replicaSetName = optStr(o['replicaSetName'], 'replicaSetName', MAX_NAME)
  if (replicaSetName !== undefined) config.replicaSetName = replicaSetName.trim()
  const uri = optStr(o['uri'], 'uri', MAX_TEXT)
  if (uri !== undefined) config.uri = uri.trim()
  if (o['maxTimeMS'] !== undefined && o['maxTimeMS'] !== null) {
    const ms = o['maxTimeMS']
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0 || ms > 2_147_483_647) {
      fail('maxTimeMS', 'must be a non-negative integer')
    }
    config.maxTimeMS = ms
  }
  if (o['mcp'] !== undefined && o['mcp'] !== null) {
    config.mcp = validateMcpSettings(o['mcp'], config.appearance.environment)
  }
  if (o['lastConnectedAt'] !== undefined && o['lastConnectedAt'] !== null) {
    config.lastConnectedAt = isoDate(o['lastConnectedAt'], 'lastConnectedAt')
  }

  if (kind === 'direct' && hostList.length !== 1) fail('hosts', 'must contain exactly one host')
  if (kind === 'replicaSet') {
    if (hostList.length < 1) fail('hosts', 'must contain at least one host')
    if (config.replicaSetName === undefined) fail('replicaSetName', 'is required')
  }
  if (kind === 'uri') {
    if (config.uri === undefined) fail('uri', 'is required')
    if (!describeUri(config.uri)) fail('uri', 'is not a valid connection string')
    if (options.legacyUri !== undefined) {
      const lifted = liftUriOptions(config)
      if (options.legacyUri === 'import' && lifted.unsupported.length > 0) {
        fail('uri', `has unsupported options: ${lifted.unsupported.join(', ')}`)
      }
      return checkStoredUri(lifted.config)
    }
    return checkStoredUri(config)
  }
  return config
}

/**
 * A saved connection string has no password and only `STORED_URI_OPTIONS`: no file paths,
 * secrets, authentication, TLS checks or proxies the structured settings would not show.
 */
function checkStoredUri(config: ConnectionConfig): ConnectionConfig {
  const uri = config.uri ?? ''
  if (uriHasPassword(uri)) fail('uri', 'must not contain a password')
  const disallowed = disallowedStoredUriOptions(uri)
  if (disallowed === null) fail('uri', 'is not a valid connection string')
  if (disallowed.length > 0) {
    fail(
      'uri',
      `must not contain the options ${disallowed.join(', ')} (use the connection settings)`
    )
  }
  return config
}

/** Validates a secrets patch: each known key may be a string (set) or null (delete). */
export function validateSecretsPatch(raw: unknown): ConnectionSecretsPatch {
  if (raw === undefined || raw === null) return {}
  const o = object(raw, 'secrets')
  const patch: ConnectionSecretsPatch = {}
  for (const name of SECRET_NAMES) {
    const value = o[name]
    if (value === undefined) continue
    if (value === null) patch[name] = null
    else patch[name] = str(value, `secrets.${name}`, MAX_SECRET)
  }
  for (const key of Object.keys(o)) {
    if (!(SECRET_NAMES as readonly string[]).includes(key)) fail(`secrets.${key}`, 'is unknown')
  }
  return patch
}
