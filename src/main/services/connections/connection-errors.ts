import type { ConnectionError, ConnectionSecrets } from '@shared/types/connection'
import { ClientOptionsError } from './client-options'
import { SshTunnelError } from './ssh-tunnel'

export const CONNECTION_ERROR_CODES = {
  authFailed: 'errors:connection.authFailed',
  timeout: 'errors:connection.timeout',
  hostNotFound: 'errors:connection.hostNotFound',
  refused: 'errors:connection.refused',
  tls: 'errors:connection.tls',
  tlsFileUnreadable: 'errors:connection.tlsFileUnreadable',
  invalidOptions: 'errors:connection.invalidOptions',
  mechanismUnavailable: 'errors:connection.mechanismUnavailable',
  notConnected: 'errors:connection.notConnected',
  notFound: 'errors:connection.notFound',
  unknown: 'errors:connection.unknown'
} as const

export type ConnectionErrorInfo = ConnectionError

const URI_PATTERN = /mongodb(?:\+srv)?:\/\/[^\s"'<>]*/gi
const MAX_MESSAGE = 1000

/**
 * Removes connection strings and every known secret value from a message, so server and
 * driver messages can be shown and logged safely.
 */
export function scrubMessage(message: string, secrets: ConnectionSecrets = {}): string {
  let result = message.replace(URI_PATTERN, 'mongodb://…')
  const values = Object.values(secrets)
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .sort((a, b) => b.length - a.length)
  for (const value of values) result = result.split(value).join('***')
  return result.length > MAX_MESSAGE ? `${result.slice(0, MAX_MESSAGE)}…` : result
}

/** Messages and codes of the error and of everything it wraps (cause, server selection). */
function collectText(error: unknown, depth = 0, out: string[] = []): string[] {
  if (depth > 5 || typeof error !== 'object' || error === null) return out
  const e = error as {
    message?: unknown
    code?: unknown
    codeName?: unknown
    cause?: unknown
    reason?: { servers?: unknown; error?: unknown }
    errorLabels?: unknown
  }
  if (typeof e.message === 'string') out.push(e.message)
  if (typeof e.code === 'string') out.push(e.code)
  if (typeof e.codeName === 'string') out.push(e.codeName)
  if (e.cause) collectText(e.cause, depth + 1, out)
  const servers = e.reason?.servers
  if (servers instanceof Map) {
    for (const server of servers.values() as Iterable<{ error?: unknown }>) {
      if (server?.error) collectText(server.error, depth + 1, out)
    }
  }
  if (e.reason?.error) collectText(e.reason.error, depth + 1, out)
  return out
}

function primaryMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * Maps any connection failure (driver, server, SSH, options) to an i18n code in the `errors`
 * namespace, keeping the original message (scrubbed of URIs and secrets).
 */
export function mapConnectionError(
  error: unknown,
  secrets: ConnectionSecrets = {}
): ConnectionErrorInfo {
  if (error instanceof SshTunnelError) {
    const info: ConnectionErrorInfo = {
      code: error.code,
      message: scrubMessage(error.message, secrets)
    }
    if (error.hostKey) info.hostKey = { ...error.hostKey }
    return info
  }
  if (error instanceof ClientOptionsError) {
    return { code: error.code, message: scrubMessage(error.message, secrets) }
  }
  const message = scrubMessage(primaryMessage(error), secrets)
  const e = error as { code?: unknown; codeName?: unknown; name?: unknown; path?: unknown }
  if (e?.code === 18 || e?.codeName === 'AuthenticationFailed') {
    return { code: CONNECTION_ERROR_CODES.authFailed, message }
  }
  if (e?.code === 'ENOENT' || e?.code === 'EACCES' || e?.code === 'EISDIR') {
    return { code: CONNECTION_ERROR_CODES.tlsFileUnreadable, message }
  }
  // An optional module of the driver (kerberos, the AWS SDK) is not part of this build.
  if (e?.name === 'MongoMissingDependencyError') {
    return { code: CONNECTION_ERROR_CODES.mechanismUnavailable, message }
  }
  if (e?.name === 'MongoParseError' || e?.name === 'MongoInvalidArgumentError') {
    return { code: CONNECTION_ERROR_CODES.invalidOptions, message }
  }

  const text = collectText(error).join('\n')
  const rule = TEXT_RULES.find(([pattern]) => pattern.test(text))
  if (rule) return { code: rule[1], message }
  if (e?.name === 'MongoServerSelectionError' || e?.name === 'MongoNetworkTimeoutError') {
    return { code: CONNECTION_ERROR_CODES.timeout, message }
  }
  return { code: CONNECTION_ERROR_CODES.unknown, message }
}

/** Checked in order against the messages and codes of the error chain. */
const TEXT_RULES: readonly (readonly [RegExp, string])[] = [
  [/authentication failed|AuthenticationFailed/i, CONNECTION_ERROR_CODES.authFailed],
  [/ENOENT|no such file/i, CONNECTION_ERROR_CODES.tlsFileUnreadable],
  [
    /certificate|\bssl\b|\btls\b|self[- ]signed|EPROTO|wrong version number/i,
    CONNECTION_ERROR_CODES.tls
  ],
  [/ENOTFOUND|EAI_AGAIN|querySrv|getaddrinfo/i, CONNECTION_ERROR_CODES.hostNotFound],
  [/ECONNREFUSED/i, CONNECTION_ERROR_CODES.refused],
  [/ETIMEDOUT|timed out|timeout/i, CONNECTION_ERROR_CODES.timeout]
]
