/**
 * Pure helpers of the Authentication tab (features/auth-mechanisms.md), unit-tested in Node.
 */
import type { AuthConfig, AuthMechanism, ConnectionConfig } from '@shared/types/connection'

/**
 * The configuration after choosing another mechanism: the user name and authentication
 * database are kept, the mechanism's own settings get their defaults, and X.509 turns TLS on
 * (it cannot work without it). In server mode OIDC starts on a workload identity, the only
 * flow offered there.
 */
export function withMechanism(
  config: ConnectionConfig,
  mechanism: AuthMechanism,
  serverMode: boolean
): ConnectionConfig {
  const auth: AuthConfig = { mechanism }
  if (config.auth.username !== undefined) auth.username = config.auth.username
  if (config.auth.authSource !== undefined) auth.authSource = config.auth.authSource
  if (mechanism === 'GSSAPI') auth.kerberos = config.auth.kerberos ?? {}
  if (mechanism === 'MONGODB-AWS') auth.aws = config.auth.aws ?? { source: 'environment' }
  if (mechanism === 'MONGODB-OIDC') {
    auth.oidc =
      config.auth.oidc ??
      (serverMode ? { flow: 'machine', environment: 'azure' } : { flow: 'browser' })
  }
  const tls = mechanism === 'MONGODB-X509' ? { ...config.tls, enabled: true } : config.tls
  return { ...config, auth, tls }
}
