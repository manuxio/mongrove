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

/** A completed sign-in. */
export interface SignInResult {
  identity: AuthIdentity
  /** Where to go now (a local path, already checked). */
  next: string
  /**
   * The OIDC ID token, kept in memory with the session only as the `id_token_hint` of
   * RP-initiated logout. Never logged or written to disk.
   */
  idToken?: string
}

/** What the server knows about the session being signed out. */
export interface SignOutRequest {
  language: LanguageCode
  /** The ID token of the session, if it had one. */
  idToken?: string
}

/**
 * An identity provider (features/server-mode.md, "Authentication"): `mock` (simulated) and
 * `oidc` (authorization code + PKCE). Sessions and everything after them are identical.
 */
export interface AuthProvider {
  readonly name: AuthProviderName
  /** Called once when the server starts (e.g. to start the OIDC discovery). */
  prepare?(): void
  /** `GET /auth/login`: shows a sign-in page or redirects to the identity provider. */
  start(auth: AuthRequest): Promise<void>
  /**
   * Completes the sign-in (`POST /auth/login` for the mock provider, `GET /auth/callback`
   * for OIDC). Resolves with the identity, or with null after answering the request itself
   * (for example by showing the page again with an error).
   */
  complete(auth: AuthRequest): Promise<SignInResult | null>
  /**
   * After the local session ended: where to send the browser (the provider's end-session
   * endpoint, or a local page). Undefined: the sign-in page.
   */
  signOutTarget?(request: SignOutRequest): Promise<string | undefined>
  /** Answers a request refused by the same-origin check (sign-in form, sign-out). */
  refuse(response: ServerResponse, language: LanguageCode): void
}
