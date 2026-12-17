/**
 * What of a SmartShell run goes into the query history (features/smartshell.md, "History").
 *
 * Like mongosh, code that handles passwords is not recorded at all: user management
 * (`createUser`, `updateUser`, `changeUserPassword`), `auth`, new connections (`connect`,
 * `Mongo`) and commands with a `pwd` field. Connection strings with a password elsewhere in
 * the code are recorded with the password replaced.
 */

/** Calls and fields whose arguments carry credentials. */
const SECRET_CODE =
  /\b(?:createUser|updateUser|changeUserPassword|auth|connect|Mongo)\s*\(|\bpwd\b/i

/** `scheme://user:password@`: the password part, up to the last `@` before the host. */
const URI_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]*):[^\s/'"`]*@/gi

export const REDACTED_PASSWORD = '****'

/** The text to record for a run, or null when the run must not be recorded. */
export function shellHistoryText(code: string): string | null {
  if (SECRET_CODE.test(code)) return null
  return code.replace(URI_CREDENTIALS, `$1:${REDACTED_PASSWORD}@`)
}
