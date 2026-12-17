import type {
  SshHostKeyInfo,
  TrustHostKeyRequest,
  TrustedHostKey
} from '@shared/types/ssh-host-keys'
import { SSH_HOST_KEY_ERROR_CODES } from '@shared/types/ssh-host-keys'
import { IpcRequestError } from '../../ipc/errors'
import {
  documentStoreOf,
  type DocumentLocation,
  type DocumentStore
} from '../../storage/json-store'
import { SSH_ERROR_CODES, SshTunnelError, type PresentedHostKey } from './ssh-tunnel'

export const KNOWN_HOSTS_FILE = 'known-hosts.json'

/** How long a presented key can be trusted after the failed attempt that showed it. */
export const PRESENTED_KEY_TTL_MS = 15 * 60 * 1000

interface KnownHostsFile {
  version: 1
  hosts: TrustedHostKey[]
}

interface Presented {
  keyType: string
  fingerprint: string
  at: number
}

export interface KnownHostsStoreOptions {
  now?: () => Date
  presentedTtlMs?: number
}

const FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/
const KEY_TYPE = /^[\x21-\x7e]{1,64}$/

/** Host names are compared case-insensitively. */
export function normalizeHost(host: string): string {
  return host.trim().toLowerCase()
}

function hostKey(host: string, port: number): string {
  return `${normalizeHost(host)}\u0000${port}`
}

function isTrustedHostKey(value: unknown): value is TrustedHostKey {
  const v = value as Partial<TrustedHostKey> | null
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.host === 'string' &&
    v.host !== '' &&
    typeof v.port === 'number' &&
    Number.isInteger(v.port) &&
    v.port > 0 &&
    v.port <= 65535 &&
    typeof v.keyType === 'string' &&
    KEY_TYPE.test(v.keyType) &&
    typeof v.fingerprint === 'string' &&
    FINGERPRINT.test(v.fingerprint) &&
    typeof v.addedAt === 'string'
  )
}

/**
 * Trusted SSH host keys (features/ssh-host-keys.md), one per SSH host and port, persisted in
 * `known-hosts.json` (public keys only: no secrets). Trust on first use: an unknown host is
 * refused with `hostKeyUnknown`, carrying the presented key, until the user trusts it; a
 * different key is refused with `hostKeyMismatch` until the user replaces it. Only keys a
 * host actually presented in the last `presentedTtlMs` can be trusted.
 */
export class KnownHostsStore {
  private readonly store: DocumentStore
  private items: TrustedHostKey[] = []
  private readonly presented = new Map<string, Presented>()
  private queue: Promise<unknown> = Promise.resolve()
  private readonly now: () => Date
  private readonly ttlMs: number

  constructor(dir: DocumentLocation, options: KnownHostsStoreOptions = {}) {
    this.store = documentStoreOf(dir)
    this.now = options.now ?? (() => new Date())
    this.ttlMs = options.presentedTtlMs ?? PRESENTED_KEY_TTL_MS
  }

  /** Reads the file; invalid or duplicate entries are skipped. */
  /**
   * Reads the file again (server mode: another replica changed it). Queued after this
   * store's pending writes.
   */
  reload(): Promise<void> {
    const result = this.queue
      .catch(() => undefined)
      .then(async () => {
        await this.load()
      })
    this.queue = result
    return result
  }

  async load(): Promise<TrustedHostKey[]> {
    const raw = await this.store.read(KNOWN_HOSTS_FILE, null)
    const list = (raw as { hosts?: unknown } | null)?.hosts
    const items: TrustedHostKey[] = []
    if (Array.isArray(list)) {
      for (const entry of list) {
        if (!isTrustedHostKey(entry)) {
          console.warn('[known-hosts] skipped an invalid entry')
          continue
        }
        const item = { ...entry, host: normalizeHost(entry.host) }
        if (!items.some((i) => hostKey(i.host, i.port) === hostKey(item.host, item.port))) {
          items.push(pick(item))
        }
      }
    }
    this.items = items
    return this.list()
  }

  /** Trusted keys sorted by host and port. */
  list(): TrustedHostKey[] {
    return this.items
      .map((item) => ({ ...item }))
      .sort((a, b) => a.host.localeCompare(b.host) || a.port - b.port)
  }

  get(host: string, port: number): TrustedHostKey | undefined {
    const found = this.items.find((i) => hostKey(i.host, i.port) === hostKey(host, port))
    return found ? { ...found } : undefined
  }

  /**
   * Checks a key presented by `host:port`: `null` when it is the trusted key, otherwise the
   * error that refuses the connection (and the key is remembered as presented).
   */
  check(host: string, port: number, key: PresentedHostKey): SshTunnelError | null {
    const known = this.get(host, port)
    if (known && known.fingerprint === key.fingerprint && known.keyType === key.keyType) {
      return null
    }
    this.presented.set(hostKey(host, port), { ...key, at: this.now().getTime() })
    const info: SshHostKeyInfo = {
      host: normalizeHost(host),
      port,
      keyType: key.keyType,
      fingerprint: key.fingerprint
    }
    if (!known) {
      return new SshTunnelError(
        SSH_ERROR_CODES.hostKeyUnknown,
        `The SSH host key of ${info.host}:${port} is not trusted yet (${key.keyType} ${key.fingerprint})`,
        info
      )
    }
    info.knownKeyType = known.keyType
    info.knownFingerprint = known.fingerprint
    return new SshTunnelError(
      SSH_ERROR_CODES.hostKeyMismatch,
      `The SSH host key of ${info.host}:${port} changed: trusted ${known.keyType} ${known.fingerprint}, presented ${key.keyType} ${key.fingerprint}`,
      info
    )
  }

  /**
   * Trusts the key `host:port` presented in a failed attempt. Refuses keys it did not present
   * recently (`hostKeyNotPresented`) and, without `replace`, a key different from a trusted
   * one (`hostKeyMismatch`).
   */
  trust(request: TrustHostKeyRequest): Promise<TrustedHostKey> {
    return this.mutate((items) => {
      const id = hostKey(request.host, request.port)
      const index = items.findIndex((i) => hostKey(i.host, i.port) === id)
      const existing = index === -1 ? undefined : items[index]
      // Already trusted (another window was faster): nothing to do.
      if (existing?.fingerprint === request.fingerprint && existing.keyType === request.keyType) {
        return { ...existing }
      }
      const seen = this.presented.get(id)
      if (
        !seen ||
        seen.fingerprint !== request.fingerprint ||
        seen.keyType !== request.keyType ||
        this.now().getTime() - seen.at > this.ttlMs
      ) {
        throw new IpcRequestError(
          SSH_HOST_KEY_ERROR_CODES.notPresented,
          'This SSH host has not presented this key recently: connect again first'
        )
      }
      if (existing && request.replace !== true) {
        throw new IpcRequestError(
          SSH_HOST_KEY_ERROR_CODES.mismatch,
          'A different key is trusted for this SSH host'
        )
      }
      const entry: TrustedHostKey = {
        host: normalizeHost(request.host),
        port: request.port,
        keyType: request.keyType,
        fingerprint: request.fingerprint,
        addedAt: this.now().toISOString()
      }
      if (index === -1) items.push(entry)
      else items[index] = entry
      this.presented.delete(id)
      return { ...entry }
    })
  }

  /** Forgets the trusted key of `host:port`; resolves whether there was one. */
  remove(host: string, port: number): Promise<boolean> {
    return this.mutate((items) => {
      const index = items.findIndex((i) => hostKey(i.host, i.port) === hostKey(host, port))
      if (index === -1) return false
      items.splice(index, 1)
      return true
    })
  }

  private mutate<T>(change: (items: TrustedHostKey[]) => T): Promise<T> {
    const run = async (): Promise<T> => {
      const items = this.items.map((i) => ({ ...i }))
      const result = change(items)
      const file: KnownHostsFile = { version: 1, hosts: items }
      await this.store.write(KNOWN_HOSTS_FILE, file)
      this.items = items
      return result
    }
    const result = this.queue.catch(() => undefined).then(run)
    this.queue = result
    return result
  }
}

function pick(item: TrustedHostKey): TrustedHostKey {
  return {
    host: item.host,
    port: item.port,
    keyType: item.keyType,
    fingerprint: item.fingerprint,
    addedAt: item.addedAt
  }
}
