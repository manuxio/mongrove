import { UPLOAD_REF_PREFIX, type AccessLevel, type CurrentUser } from '@shared/types/auth'
import { storedUriOnly } from '@shared/connections/uri'
import {
  emptySecretFlags,
  type ConnectionConfig,
  type SavedConnection,
  type SecretFlags
} from '@shared/types/connection'
import { invalidRequest } from '../../main/ipc/errors'

/**
 * What a user may see of a connection (features/server-mode.md, "What a normal user sees"):
 * name, environment, colour, hosts and safety settings, but no credentials. Admins get the
 * full configuration (secrets are write-only for them too: only `SecretFlags` travel).
 * The connection string keeps only `STORED_URI_OPTIONS` (no user info, file paths or
 * secret-bearing options, even if one was saved before that rule).
 */
export function connectionViewFor(
  user: CurrentUser,
  config: ConnectionConfig,
  secrets: SecretFlags,
  access: AccessLevel
): SavedConnection {
  if (user.isAdmin) return { config, secrets, access }
  const view = structuredClone(config)
  if (view.uri !== undefined) {
    const stripped = storedUriOnly(view.uri)
    if (stripped === null) delete view.uri
    else view.uri = stripped
  }
  delete view.auth.username
  delete view.tls.caFile
  delete view.tls.certificateFile
  delete view.tls.keyFile
  delete view.ssh.privateKeyFile
  view.ssh.username = ''
  return { config: view, secrets: emptySecretFlags(), access }
}

/**
 * In server mode the TLS/SSH files of a configuration must be uploads (`upload:<id>`):
 * a local path would let an admin make the server read any of its own files.
 */
export function requireUploadRefs(config: ConnectionConfig): void {
  const files: [string, string | undefined][] = [
    ['tls.caFile', config.tls.caFile],
    ['tls.certificateFile', config.tls.certificateFile],
    ['tls.keyFile', config.tls.keyFile],
    ['ssh.privateKeyFile', config.ssh.privateKeyFile]
  ]
  for (const [field, value] of files) {
    if (value !== undefined && !value.startsWith(UPLOAD_REF_PREFIX)) {
      throw invalidRequest(`${field} must be an uploaded file`)
    }
  }
}
