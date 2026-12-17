/**
 * SSH host key verification (features/ssh-host-keys.md): a known-hosts store with trust on
 * first use. Keys are public, so they travel over IPC and are stored as plain JSON.
 */

export const SSH_HOST_KEY_ERROR_CODES = {
  /** First connection through this SSH host: the key must be trusted first. */
  unknown: 'errors:ssh.hostKeyUnknown',
  /** The SSH host presented a key different from the trusted one. */
  mismatch: 'errors:ssh.hostKeyMismatch',
  /** `sshHostKeys:trust` for a key this host has not presented recently. */
  notPresented: 'errors:ssh.hostKeyNotPresented'
} as const

/** The key an SSH host presented, carried by `hostKeyUnknown` / `hostKeyMismatch` errors. */
export interface SshHostKeyInfo {
  /** SSH host as written in the connection, lower case. */
  host: string
  port: number
  /** SSH key type, e.g. `ssh-ed25519`, `ecdsa-sha2-nistp256`, `ssh-rsa`. */
  keyType: string
  /** `SHA256:` followed by the unpadded base64 SHA-256 of the key (OpenSSH format). */
  fingerprint: string
  /** With `hostKeyMismatch`: the trusted key's type. */
  knownKeyType?: string
  /** With `hostKeyMismatch`: the trusted key's fingerprint. */
  knownFingerprint?: string
}

/** One trusted host key. */
export interface TrustedHostKey {
  host: string
  port: number
  keyType: string
  fingerprint: string
  /** ISO time it was trusted. */
  addedAt: string
}

export interface TrustHostKeyRequest {
  host: string
  port: number
  keyType: string
  fingerprint: string
  /** Required to replace a different trusted key of the same host (after confirmation). */
  replace?: boolean
}

export interface RemoveHostKeyRequest {
  host: string
  port: number
}

/** Whether an error carries a host key to trust (unknown) or to replace (mismatch). */
export function hostKeyOf(
  error: { code: string; hostKey?: SshHostKeyInfo } | undefined
): SshHostKeyInfo | undefined {
  if (!error?.hostKey) return undefined
  if (
    error.code !== SSH_HOST_KEY_ERROR_CODES.unknown &&
    error.code !== SSH_HOST_KEY_ERROR_CODES.mismatch
  ) {
    return undefined
  }
  return error.hostKey
}
