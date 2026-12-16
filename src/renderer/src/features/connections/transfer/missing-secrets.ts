import type { SavedConnection } from '@shared/types/connection'

export interface MissingSecrets {
  password: boolean
  sshPassword: boolean
}

/**
 * Secrets a saved connection needs but does not have (an imported connection's password is
 * asked for on first connection; features/connection-import-export.md).
 */
export function missingSecrets({ config, secrets }: SavedConnection): MissingSecrets {
  return {
    password: config.auth.mechanism !== 'none' && !!config.auth.username && !secrets.password,
    sshPassword: config.ssh.enabled && config.ssh.auth === 'password' && !secrets.sshPassword
  }
}

export function hasMissingSecrets(connection: SavedConnection): boolean {
  const missing = missingSecrets(connection)
  return missing.password || missing.sshPassword
}
