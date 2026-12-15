import type { IncomingMessage, ServerResponse } from 'node:http'
import type { LanguageCode } from '@shared/locales/languages'
import type { AuthProviderName } from '../config'

/** Who signed in, as reported by the identity provider. */
export interface AuthIdentity {
  sub: string
  name: string
  email?: string
  /** The `groups` claim (group ids), if the provider sends one. */
  groups?: string[]
}

export interface AuthRequest {
  request: IncomingMessage
  response: ServerResponse
  language: LanguageCode
  /** Where to go after signing in (a local path, already checked). */
  next: string
}

/**
 * An identity provider (features/server-mode.md, "Authentication"). `mock` is implemented;
 * `oidc` (authorization code + PKCE) will implement the same interface, so sessions and
 * everything after them are identical.
 */
export interface AuthProvider {
  readonly name: AuthProviderName
  /** `GET /auth/login`: shows a sign-in page or redirects to the identity provider. */
  start(auth: AuthRequest): Promise<void>
  /**
   * Completes the sign-in (`POST /auth/login` for the mock provider, the callback for OIDC).
   * Resolves with the identity, or with null after answering the request itself (for example
   * by showing the page again with an error).
   */
  complete(auth: AuthRequest): Promise<AuthIdentity | null>
}
