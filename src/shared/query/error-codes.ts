/**
 * i18n error codes (namespace `errors`) used by the query parser and by the explorer/query
 * services. Each one is a translation key; server errors carry the server's own message,
 * which is not translated.
 */
export const QUERY_ERROR_CODES = {
  /** The text is not valid shell syntax (position of the syntax error attached). */
  syntax: 'errors:query.syntax',
  /** Valid JavaScript, but uses something that is not allowed (function call, variable…). */
  unsupportedExpression: 'errors:query.unsupportedExpression',
  /** The field must be a document `{ … }`, not an array or a scalar. */
  notAnObject: 'errors:query.notAnObject',
  /** A BSON helper received an invalid value, e.g. `ObjectId("xyz")` or `ISODate("nope")`. */
  invalidValue: 'errors:query.invalidValue',
  /** The operation was stopped by the user. */
  cancelled: 'errors:query.cancelled',
  /** The server stopped the operation because it exceeded maxTimeMS (server message kept). */
  timeout: 'errors:query.timeout',
  /** Any other error reported by the server or the driver (server message kept). */
  server: 'errors:query.server',
  /**
   * The server refused the operation: the connected user lacks the privilege (code 13,
   * `Unauthorized`). The server message is kept (features/error-states.md).
   */
  notAuthorized: 'errors:query.notAuthorized',
  /** The server stopped answering or the connection dropped (driver message kept). */
  connectionLost: 'errors:query.connectionLost'
} as const

export type QueryErrorCode = (typeof QUERY_ERROR_CODES)[keyof typeof QUERY_ERROR_CODES]

/** Codes whose message is the server's or the driver's own: shown under the translated text. */
export const SERVER_MESSAGE_CODES: readonly string[] = [
  QUERY_ERROR_CODES.server,
  QUERY_ERROR_CODES.timeout,
  QUERY_ERROR_CODES.notAuthorized,
  QUERY_ERROR_CODES.connectionLost
]
