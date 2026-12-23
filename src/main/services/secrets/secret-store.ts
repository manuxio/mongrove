import { SECRET_NAMES } from '@shared/connections/validate'
import {
  emptySecretFlags,
  type ConnectionSecrets,
  type ConnectionSecretsPatch,
  type SecretFlags,
  type SecretName
} from '@shared/types/connection'
import { IpcRequestError } from '../../ipc/errors'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'

export const SECRETS_FILE = 'secrets.json'

export const SECRET_ERROR_CODES = {
  unavailable: 'errors:secrets.unavailable'
} as const

/** OS-backed encryption (Electron `safeStorage` in the app, a fake in tests). */
export interface Encryptor {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

type StoredSecrets = Partial<Record<SecretName, string>>

interface SecretsFile {
  version: 1
  /** connection id → secret name → base64 ciphertext. */
  connections: Record<string, StoredSecrets>
}

/**
 * Connection secrets, encrypted with the OS keychain and persisted in `secrets.json` as base64
 * ciphertext. Plain text is never written to disk: if encryption is unavailable, saving a
 * secret fails with `errors:secrets.unavailable`. Secret values are never logged.
 */
export class SecretStore {
  private readonly store: DocumentStore
  private data: Record<string, StoredSecrets> = {}
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    dir: DocumentLocation,
    private readonly encryptor: Encryptor
  ) {
    this.store = documentStoreOf(dir)
  }

  async load(): Promise<void> {
    const raw = await this.store.read(SECRETS_FILE, null)
    this.data = parseFile(raw)
  }

  /** Reads the file again (server mode: another replica changed it), after pending writes. */
  reload(): Promise<void> {
    const result = this.queue.catch(() => undefined).then(() => this.load())
    this.queue = result
    return result
  }

  isAvailable(): boolean {
    return this.encryptor.isAvailable()
  }

  /** Decrypted secrets of a connection. Secrets that cannot be decrypted are skipped. */
  get(connectionId: string): ConnectionSecrets {
    const stored = this.data[connectionId]
    const result: ConnectionSecrets = {}
    if (!stored) return result
    for (const name of SECRET_NAMES) {
      const cipher = stored[name]
      if (cipher === undefined) continue
      try {
        result[name] = this.encryptor.decrypt(Buffer.from(cipher, 'base64'))
      } catch {
        console.warn(`[secrets] cannot decrypt secret "${name}" of a connection; ignored`)
      }
    }
    return result
  }

  /** Connections with a secret that cannot be decrypted (the encryption key changed). */
  unreadable(): string[] {
    return Object.keys(this.data).filter((id) =>
      Object.values(this.data[id] ?? {}).some((cipher) => {
        try {
          this.encryptor.decrypt(Buffer.from(cipher, 'base64'))
          return false
        } catch {
          return true
        }
      })
    )
  }

  /** Which secrets are stored for a connection. */
  flags(connectionId: string): SecretFlags {
    const flags = emptySecretFlags()
    const stored = this.data[connectionId]
    if (stored) for (const name of SECRET_NAMES) flags[name] = stored[name] !== undefined
    return flags
  }

  /**
   * Applies a patch: a string sets the secret (an empty string deletes it), null deletes it, a
   * missing key keeps the stored value.
   */
  apply(connectionId: string, patch: ConnectionSecretsPatch): Promise<SecretFlags> {
    return this.enqueue(async () => {
      const next: StoredSecrets = { ...this.data[connectionId] }
      let changed = false
      for (const name of SECRET_NAMES) {
        const value = patch[name]
        if (value === undefined) continue
        if (value === null || value === '') {
          if (next[name] !== undefined) {
            delete next[name]
            changed = true
          }
          continue
        }
        if (!this.encryptor.isAvailable()) {
          throw new IpcRequestError(SECRET_ERROR_CODES.unavailable, 'Encryption is unavailable')
        }
        next[name] = this.encryptor.encrypt(value).toString('base64')
        changed = true
      }
      if (changed) await this.commit(connectionId, next)
      return this.flags(connectionId)
    })
  }

  /** Copies every stored secret of `from` to `to` (replacing those of `to`). */
  copy(from: string, to: string): Promise<void> {
    return this.enqueue(async () => {
      const source = this.data[from]
      if (!source && !this.data[to]) return
      await this.commit(to, { ...source })
    })
  }

  delete(connectionId: string): Promise<void> {
    return this.enqueue(async () => {
      if (!this.data[connectionId]) return
      await this.commit(connectionId, {})
    })
  }

  private async commit(connectionId: string, secrets: StoredSecrets): Promise<void> {
    const data = { ...this.data }
    if (Object.keys(secrets).length === 0) delete data[connectionId]
    else data[connectionId] = secrets
    const file: SecretsFile = { version: 1, connections: data }
    await this.store.write(SECRETS_FILE, file)
    this.data = data
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.catch(() => undefined).then(task)
    this.queue = result
    return result
  }
}

function parseFile(raw: unknown): Record<string, StoredSecrets> {
  const result: Record<string, StoredSecrets> = {}
  if (typeof raw !== 'object' || raw === null) return result
  const connections = (raw as { connections?: unknown }).connections
  if (typeof connections !== 'object' || connections === null) return result
  for (const [id, value] of Object.entries(connections as Record<string, unknown>)) {
    if (typeof value !== 'object' || value === null) continue
    const secrets: StoredSecrets = {}
    for (const name of SECRET_NAMES) {
      const cipher = (value as Record<string, unknown>)[name]
      if (typeof cipher === 'string' && cipher !== '') secrets[name] = cipher
    }
    if (Object.keys(secrets).length > 0) result[id] = secrets
  }
  return result
}
