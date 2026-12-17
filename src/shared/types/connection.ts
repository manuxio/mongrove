import type { AccessLevel } from './auth'
import type { McpConnectionSettings } from './mcp'
import type { SshHostKeyInfo } from './ssh-host-keys'
/**
 * Saved connection model, shared by main and renderer.
 *
 * Secrets (passwords, passphrases) are NEVER part of `ConnectionConfig`: main keeps them
 * encrypted with `safeStorage` and the renderer only sees `SecretFlags`.
 */

export type ConnectionKind = 'direct' | 'replicaSet' | 'uri'

export type ReadPreferenceMode =
  'primary' | 'primaryPreferred' | 'secondary' | 'secondaryPreferred' | 'nearest'

export const READ_PREFERENCE_MODES: readonly ReadPreferenceMode[] = [
  'primary',
  'primaryPreferred',
  'secondary',
  'secondaryPreferred',
  'nearest'
]

export type AuthMechanism =
  | 'none'
  | 'DEFAULT'
  | 'SCRAM-SHA-256'
  | 'SCRAM-SHA-1'
  /** Client certificate (TLS required); the user name is the certificate subject. */
  | 'MONGODB-X509'
  /** LDAP through SASL PLAIN, authenticated against `$external`. */
  | 'PLAIN'
  /** Kerberos. */
  | 'GSSAPI'
  /** AWS IAM. */
  | 'MONGODB-AWS'
  /** OpenID Connect (workload identity or, in the desktop app, browser sign-in). */
  | 'MONGODB-OIDC'

/** `CANONICALIZE_HOST_NAME` of Kerberos (`none` = use the host name as written). */
export type KerberosCanonicalization = 'none' | 'forward' | 'forwardAndReverse'

/** GSSAPI properties; every field optional (driver defaults: service `mongodb`, no realm). */
export interface KerberosOptions {
  serviceName?: string
  serviceRealm?: string
  canonicalizeHostName?: KerberosCanonicalization
}

/**
 * Where MONGODB-AWS credentials come from: the AWS environment of the computer that connects
 * (variables, shared files, instance or task role) or an access key stored with the
 * connection (id in `auth.username`, secret key in the `password` secret, optional session
 * token in `awsSessionToken`).
 */
export type AwsCredentialSource = 'environment' | 'accessKey'

export interface AwsOptions {
  source: AwsCredentialSource
}

/**
 * OIDC flow: `machine` uses a built-in workload environment of the driver; `browser` is the
 * interactive sign-in of a person (desktop app only).
 */
export type OidcFlow = 'machine' | 'browser'

export type OidcEnvironment = 'azure' | 'gcp' | 'k8s'

export interface OidcOptions {
  flow: OidcFlow
  /** `machine` only. */
  environment?: OidcEnvironment
  /** `machine` with `azure` or `gcp` (required there): the token audience. */
  tokenResource?: string
  /**
   * `browser` only: trust the server's identity provider even when the host is not in the
   * driver's default list of allowed hosts (`ALLOWED_HOSTS: ['*']`).
   */
  trustedEndpoint?: boolean
}

export type Environment = 'production' | 'test' | 'development' | 'none'

export interface HostPort {
  host: string
  port: number
}

export interface AuthConfig {
  mechanism: AuthMechanism
  /**
   * User name; per mechanism: the certificate subject (X.509, optional), the Kerberos
   * principal, the AWS access key id (`accessKey` source), the OIDC principal (optional).
   */
  username?: string
  /**
   * Defaults to "admin" when empty. Only for DEFAULT and SCRAM: the other mechanisms always
   * authenticate against `$external`.
   */
  authSource?: string
  /** GSSAPI only. */
  kerberos?: KerberosOptions
  /** MONGODB-AWS only (missing = `environment`). */
  aws?: AwsOptions
  /** MONGODB-OIDC only. */
  oidc?: OidcOptions
}

export interface TlsConfig {
  enabled: boolean
  /** Path of the CA bundle (PEM). */
  caFile?: string
  /** Path of the client certificate (PEM). May also contain the key. */
  certificateFile?: string
  /** Path of the client key (PEM), when separate from the certificate. */
  keyFile?: string
  allowInvalidCertificates: boolean
  allowInvalidHostnames: boolean
}

export type SshAuthMethod = 'password' | 'privateKey'

export interface SshConfig {
  enabled: boolean
  host: string
  port: number
  username: string
  auth: SshAuthMethod
  privateKeyFile?: string
}

export interface WarningBarConfig {
  enabled: boolean
  /** e.g. "PRODUCTION". */
  title: string
  /** Free text with variables {connection} {host} {database} {user} {mode}. */
  message: string
}

/**
 * Background of the warning bar: `'environment'` (the environment's colour,
 * ENVIRONMENT_BAR_COLORS), `'connection'` (the connection's own colour, the environment's
 * when it has none) or one of CONNECTION_COLORS. A plain string because palette colours are
 * hex values; validated by `isWarningBarColor`.
 */
export type WarningBarColor = string

/**
 * How the connection's colour shows in the workspace while one of its tabs is active (§13):
 * - `none`: not shown;
 * - `line`: a line along the bottom of the top bar;
 * - `border`: a frame around the main area (tab strip and tab content);
 * - `tint`: a soft gradient of the colour over the chrome (top bar, sidebar, status bar).
 */
export const WORKSPACE_COLOR_STYLES = ['none', 'line', 'border', 'tint'] as const
export type WorkspaceColorStyle = (typeof WORKSPACE_COLOR_STYLES)[number]

/** Tint strength range in percent (whole numbers; the slider moves in steps of 2). */
export const WORKSPACE_TINT_MIN = 0
export const WORKSPACE_TINT_MAX = 40
export const WORKSPACE_TINT_STEP = 2
export const DEFAULT_WORKSPACE_TINT = 12

export interface WorkspaceColorConfig {
  style: WorkspaceColorStyle
  /**
   * Tint only: percentage of the colour at the strongest point of the gradient, 0–40.
   * Lowered per colour and theme when chrome text would drop below 4.5:1 contrast.
   */
  strength: number
}

export interface AppearanceConfig {
  environment: Environment
  /** One of CONNECTION_COLORS, or null for no colour. */
  color: string | null
  /** Replaces the `tintWorkspace` boolean of older files (migrated on load). */
  workspaceColor: WorkspaceColorConfig
  warningBar: WarningBarConfig
  /** Missing in files written before it existed: read as 'environment'. */
  warningBarColor: WarningBarColor
  readOnlyByDefault: boolean
  /** Type the collection/database name to confirm deletes and drops. */
  typedConfirmation: boolean
}

export interface ConnectionConfig {
  id: string
  name: string
  /** Optional group/folder name in the connection manager. */
  group?: string
  kind: ConnectionKind
  /** `direct`: exactly one host. `replicaSet`: the seed list. Unused for `uri`. */
  hosts: HostPort[]
  replicaSetName?: string
  /** `uri` kind only: mongodb:// or mongodb+srv:// WITHOUT the password. */
  uri?: string
  auth: AuthConfig
  tls: TlsConfig
  ssh: SshConfig
  readPreference: ReadPreferenceMode
  /** Default query timeout for this connection, in ms (0 or undefined = Settings default). */
  maxTimeMS?: number
  appearance: AppearanceConfig
  /**
   * MCP server settings (features/mcp-server.md). Absent in files written before it existed
   * and on connections never exposed: read as `defaultMcpSettings()` (hidden).
   */
  mcp?: McpConnectionSettings
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601. */
  lastConnectedAt?: string
}

/** Secrets for a connection. Only travel renderer → main (on save/test), never back. */
export interface ConnectionSecrets {
  password?: string
  tlsKeyPassphrase?: string
  sshPassword?: string
  sshPassphrase?: string
  /** MONGODB-AWS with an access key: the optional session token of temporary credentials. */
  awsSessionToken?: string
}

export type SecretName = keyof ConnectionSecrets

/**
 * Secret changes sent with a save: a string sets the secret, `null` deletes it, a missing key
 * keeps the stored value.
 */
export type ConnectionSecretsPatch = { [K in SecretName]?: string | null }

/** Which secrets are stored, so the UI can show "••••" placeholders. */
export type SecretFlags = { [K in SecretName]: boolean }

/** A saved connection as the renderer sees it. */
export interface SavedConnection {
  config: ConnectionConfig
  secrets: SecretFlags
  /**
   * Server mode only: the current user's access to this connection. Absent in the desktop
   * app, where everything is read & write.
   */
  access?: AccessLevel
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error'

export type TopologyKind = 'standalone' | 'replicaSet' | 'sharded' | 'unknown'

/** Information about a live connection. */
export interface ConnectionStatus {
  connectionId: string
  state: ConnectionState
  topology?: TopologyKind
  replicaSetName?: string
  serverVersion?: string
  /** i18n error code (`errors:…`) or, for server errors, the server message. */
  error?: ConnectionError
  /**
   * Server mode, with `state: 'disconnected'`: the connection was closed because the user
   * lost access to it. Its tabs stay open and show the "no access" state.
   */
  reason?: 'accessRevoked'
  /**
   * With `state: 'connected'`: set while no server of the connection answers (ISO time when
   * it was noticed). The driver keeps trying in the background and the field disappears as
   * soon as a server answers again (features/error-states.md).
   */
  lostSince?: string
}

/** Result of "Test connection". */
export interface ConnectionTestResult {
  ok: boolean
  durationMs: number
  topology?: TopologyKind
  replicaSetName?: string
  serverVersion?: string
  error?: ConnectionError
}

/** A connection failure: i18n `code` and the (scrubbed) original message. */
export interface ConnectionError {
  code: string
  message: string
  /**
   * With `errors:ssh.hostKeyUnknown` / `errors:ssh.hostKeyMismatch`: the key the SSH host
   * presented, to show and trust (features/ssh-host-keys.md).
   */
  hostKey?: SshHostKeyInfo
}

/** Palette offered in the connection dialog (§13). */
export const CONNECTION_COLORS = [
  '#c0392b',
  '#d35400',
  '#b7950b',
  '#1e8449',
  '#2e64c4',
  '#8e44ad'
] as const

export function emptySecretFlags(): SecretFlags {
  return {
    password: false,
    tlsKeyPassphrase: false,
    sshPassword: false,
    sshPassphrase: false,
    awsSessionToken: false
  }
}
