/**
 * Credentials the driver takes as functions (features/auth-mechanisms.md). `ClientSettings`
 * carries them as plain data, so the settings can be sent to the SmartShell worker
 * (structured clone); each side turns them into driver callbacks with `applyAuthCallbacks`.
 */
import type { MongoClientOptions } from 'mongodb'

/** MONGODB-AWS access key stored with the connection. */
export interface AwsStaticCredentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken?: string
}

export interface AuthCallbackData {
  /** MONGODB-AWS with an access key: given to the driver as `AWS_CREDENTIAL_PROVIDER`. */
  aws?: AwsStaticCredentials
  /**
   * MONGODB-OIDC: an access token already obtained by the desktop app's browser sign-in
   * (SmartShell worker only), given as `OIDC_CALLBACK`.
   */
  oidcAccessToken?: string
}

/** Adds the driver callbacks for `data` to `options.authMechanismProperties`. */
export function applyAuthCallbacks(
  options: MongoClientOptions,
  data: AuthCallbackData | undefined
): void {
  if (!data) return
  if (data.aws) {
    const { accessKeyId, secretAccessKey, sessionToken } = data.aws
    const credentials =
      sessionToken === undefined
        ? { accessKeyId, secretAccessKey }
        : { accessKeyId, secretAccessKey, sessionToken }
    options.authMechanismProperties = {
      ...options.authMechanismProperties,
      AWS_CREDENTIAL_PROVIDER: () => Promise.resolve(credentials)
    }
  }
  if (data.oidcAccessToken !== undefined) {
    const accessToken = data.oidcAccessToken
    options.authMechanismProperties = {
      ...options.authMechanismProperties,
      OIDC_CALLBACK: () => Promise.resolve({ accessToken })
    }
  }
}
