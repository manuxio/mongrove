/**
 * Rules of the authentication mechanisms (features/auth-mechanisms.md), shared by the
 * connection dialog, the validators, the URI parser/exporter and the client options. Pure.
 */
import type {
  AuthConfig,
  AuthMechanism,
  AwsCredentialSource,
  KerberosCanonicalization,
  OidcEnvironment,
  OidcFlow
} from '../types/connection'

/** Every mechanism, in the order of the dialog's list. */
export const AUTH_MECHANISMS: readonly AuthMechanism[] = [
  'none',
  'DEFAULT',
  'SCRAM-SHA-256',
  'SCRAM-SHA-1',
  'MONGODB-X509',
  'PLAIN',
  'GSSAPI',
  'MONGODB-AWS',
  'MONGODB-OIDC'
]

export const KERBEROS_CANONICALIZATIONS: readonly KerberosCanonicalization[] = [
  'none',
  'forward',
  'forwardAndReverse'
]
export const AWS_CREDENTIAL_SOURCES: readonly AwsCredentialSource[] = ['environment', 'accessKey']
export const OIDC_FLOWS: readonly OidcFlow[] = ['machine', 'browser']
export const OIDC_ENVIRONMENTS: readonly OidcEnvironment[] = ['azure', 'gcp', 'k8s']

/** The database every non-password mechanism authenticates against. */
export const EXTERNAL_AUTH_SOURCE = '$external'
export const DEFAULT_KERBEROS_SERVICE = 'mongodb'

/** DEFAULT and SCRAM: user + password against an authentication database. */
export function isPasswordMechanism(mechanism: AuthMechanism): boolean {
  return mechanism === 'DEFAULT' || mechanism === 'SCRAM-SHA-256' || mechanism === 'SCRAM-SHA-1'
}

/** Mechanisms whose authentication database is always `$external`. */
export function usesExternalSource(mechanism: AuthMechanism): boolean {
  return mechanism !== 'none' && !isPasswordMechanism(mechanism)
}

function awsSource(auth: AuthConfig): AwsCredentialSource {
  return auth.aws?.source ?? 'environment'
}

/** OIDC flow, `browser` when not set (what a connection string without ENVIRONMENT means). */
export function oidcFlow(auth: AuthConfig): OidcFlow {
  return auth.oidc?.flow ?? 'browser'
}

/** Azure and GCP workload identities need the token audience (TOKEN_RESOURCE). */
export function oidcNeedsTokenResource(environment: OidcEnvironment | undefined): boolean {
  return environment === 'azure' || environment === 'gcp'
}

/** True when a user name must be given. */
export function requiresUsername(auth: AuthConfig): boolean {
  switch (auth.mechanism) {
    case 'DEFAULT':
    case 'SCRAM-SHA-256':
    case 'SCRAM-SHA-1':
    case 'PLAIN':
    case 'GSSAPI':
      return true
    case 'MONGODB-AWS':
      return awsSource(auth) === 'accessKey'
    default:
      return false
  }
}

/** True when the mechanism accepts a user name at all. */
export function allowsUsername(auth: AuthConfig): boolean {
  switch (auth.mechanism) {
    case 'none':
      return false
    case 'MONGODB-AWS':
      return awsSource(auth) === 'accessKey'
    case 'MONGODB-OIDC':
      // The driver refuses a user name with a non-Azure environment.
      return oidcFlow(auth) === 'browser' || auth.oidc?.environment === 'azure'
    default:
      return true
  }
}

/** True when the `password` secret is used (for AWS it is the secret access key). */
export function usesPassword(auth: AuthConfig): boolean {
  switch (auth.mechanism) {
    case 'DEFAULT':
    case 'SCRAM-SHA-256':
    case 'SCRAM-SHA-1':
    case 'PLAIN':
    case 'GSSAPI':
      return true
    case 'MONGODB-AWS':
      return awsSource(auth) === 'accessKey'
    default:
      return false
  }
}

/** True when a connection cannot authenticate without the `password` secret. */
export function requiresPassword(auth: AuthConfig): boolean {
  return usesPassword(auth) && auth.mechanism !== 'GSSAPI' && !!auth.username
}

/** True when the `awsSessionToken` secret is used. */
export function usesSessionToken(auth: AuthConfig): boolean {
  return auth.mechanism === 'MONGODB-AWS' && awsSource(auth) === 'accessKey'
}

/**
 * True when the mechanism authenticates with an identity of the computer that connects
 * (AWS environment, Kerberos ticket cache, OIDC workload) instead of what the user entered.
 * In server mode that is the server's identity.
 */
export function usesAmbientIdentity(auth: AuthConfig): boolean {
  if (auth.mechanism === 'GSSAPI') return true
  if (auth.mechanism === 'MONGODB-AWS') return awsSource(auth) === 'environment'
  if (auth.mechanism === 'MONGODB-OIDC') return oidcFlow(auth) === 'machine'
  return false
}

/** True for the interactive OIDC sign-in, available only in the desktop app. */
export function usesOidcBrowser(auth: AuthConfig): boolean {
  return auth.mechanism === 'MONGODB-OIDC' && oidcFlow(auth) === 'browser'
}

function trimmed(value: string | undefined): string | undefined {
  const t = value?.trim()
  return t ? t : undefined
}

/**
 * The auth settings with trimmed values and only the fields the mechanism uses (the user
 * name is kept only where allowed, sub-settings only for their mechanism).
 */
export function normalizeAuth(auth: AuthConfig): AuthConfig {
  const { mechanism } = auth
  if (mechanism === 'none') return { mechanism }
  const next: AuthConfig = { mechanism }
  if (mechanism === 'MONGODB-AWS') next.aws = { source: awsSource(auth) }
  if (mechanism === 'MONGODB-OIDC') {
    const flow = oidcFlow(auth)
    if (flow === 'machine') {
      next.oidc = { flow }
      if (auth.oidc?.environment) next.oidc.environment = auth.oidc.environment
      const resource = trimmed(auth.oidc?.tokenResource)
      if (resource && oidcNeedsTokenResource(auth.oidc?.environment)) {
        next.oidc.tokenResource = resource
      }
    } else {
      next.oidc = { flow }
      if (auth.oidc?.trustedEndpoint) next.oidc.trustedEndpoint = true
    }
  }
  if (mechanism === 'GSSAPI') {
    const kerberos: NonNullable<AuthConfig['kerberos']> = {}
    const serviceName = trimmed(auth.kerberos?.serviceName)
    const serviceRealm = trimmed(auth.kerberos?.serviceRealm)
    const canonicalize = auth.kerberos?.canonicalizeHostName
    if (serviceName) kerberos.serviceName = serviceName
    if (serviceRealm) kerberos.serviceRealm = serviceRealm
    if (canonicalize && canonicalize !== 'none') kerberos.canonicalizeHostName = canonicalize
    if (Object.keys(kerberos).length > 0) next.kerberos = kerberos
  }
  const username = trimmed(auth.username)
  if (username && allowsUsername(next)) next.username = username
  const authSource = trimmed(auth.authSource)
  if (authSource && isPasswordMechanism(mechanism)) next.authSource = authSource
  return next
}
