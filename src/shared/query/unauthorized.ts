/**
 * What a MongoDB authorization error (code 13, `Unauthorized`) says about the refused
 * operation, read from the server message so the interface can explain it
 * (features/error-states.md). Only names are extracted; values are never read.
 */
export interface UnauthorizedInfo {
  /** The command the server refused (`find`, `usersInfo`, …), when the message names it. */
  command: string | null
  /** The database it was refused on, when the message names it. */
  database: string | null
  /** The server asks for authentication: the connection signs in with no user. */
  needsAuthentication: boolean
}

const MAX_NAME = 120

// `not authorized on test to execute command { find: "c", … }`
const NOT_AUTHORIZED = /not authorized on (\S+) to execute command \{\s*"?([A-Za-z_$][\w$]*)"?\s*:/i
// `Command find requires authentication`
const REQUIRES_AUTH = /command (\S+) requires authentication/i

function name(value: string | undefined): string | null {
  if (value === undefined || value === '' || value.length > MAX_NAME) return null
  return value
}

/** Reads the command and database out of an authorization error message. */
export function parseUnauthorizedMessage(message: string): UnauthorizedInfo {
  const notAuthorized = NOT_AUTHORIZED.exec(message)
  if (notAuthorized) {
    return {
      command: name(notAuthorized[2]),
      database: name(notAuthorized[1]),
      needsAuthentication: false
    }
  }
  const requiresAuth = REQUIRES_AUTH.exec(message)
  if (requiresAuth) {
    return { command: name(requiresAuth[1]), database: null, needsAuthentication: true }
  }
  return { command: null, database: null, needsAuthentication: false }
}
