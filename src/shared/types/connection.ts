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

export type AuthMechanism = 'none' | 'DEFAULT' | 'SCRAM-SHA-256' | 'SCRAM-SHA-1'

export type Environment = 'production' | 'test' | 'development' | 'none'

export interface HostPort {
  host: string
  port: number
}

export interface AuthConfig {
  mechanism: AuthMechanism
  username?: string
  /** Defaults to "admin" when empty. */
  authSource?: string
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

export interface AppearanceConfig {
  environment: Environment
  /** One of CONNECTION_COLORS, or null for no colour. */
  color: string | null
  tintWorkspace: boolean
  warningBar: WarningBarConfig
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
  error?: { code: string; message: string }
}

/** Result of "Test connection". */
export interface ConnectionTestResult {
  ok: boolean
  durationMs: number
  topology?: TopologyKind
  replicaSetName?: string
  serverVersion?: string
  error?: { code: string; message: string }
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
  return { password: false, tlsKeyPassphrase: false, sshPassword: false, sshPassphrase: false }
}
