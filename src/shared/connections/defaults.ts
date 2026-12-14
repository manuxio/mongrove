import type { ConnectionConfig } from '../types/connection'

export const DEFAULT_MONGO_PORT = 27017
export const DEFAULT_SSH_PORT = 22
export const DEFAULT_AUTH_SOURCE = 'admin'

/** Every field of a new connection except identity and creation time. */
export function defaultConnectionFields(): Omit<ConnectionConfig, 'id' | 'name' | 'createdAt'> {
  return {
    kind: 'direct',
    hosts: [{ host: 'localhost', port: DEFAULT_MONGO_PORT }],
    auth: { mechanism: 'none' },
    tls: { enabled: false, allowInvalidCertificates: false, allowInvalidHostnames: false },
    ssh: { enabled: false, host: '', port: DEFAULT_SSH_PORT, username: '', auth: 'password' },
    readPreference: 'primary',
    appearance: {
      environment: 'none',
      color: null,
      workspaceColor: { style: 'none', strength: 12 },
      warningBar: { enabled: false, title: '', message: '' },
      warningBarColor: 'environment',
      readOnlyByDefault: false,
      typedConfirmation: false
    }
  }
}

/** A new direct connection to localhost:27017 with every option off. `name` is empty. */
export function newConnectionConfig(id: string, now: Date): ConnectionConfig {
  return { id, name: '', ...defaultConnectionFields(), createdAt: now.toISOString() }
}
