import { randomUUID } from 'node:crypto'
import {
  TRANSFER_ERROR_CODES,
  TransferError,
  addWarning,
  type ParsedEntry,
  type ParsedImport
} from '@shared/connections/transfer/common'
import { parseImportText } from '@shared/connections/transfer/detect'
import { buildMongroveFile } from '@shared/connections/transfer/mongrove-file'
import { buildUriList, type ExportCredentials } from '@shared/connections/transfer/uri-list'
import { stripUriCredentials } from '@shared/connections/uri'
import { validateConnectionConfig } from '@shared/connections/validate'
import { UPLOAD_REF_PREFIX } from '@shared/types/auth'
import type {
  ConnectionConfig,
  ConnectionSecrets,
  ConnectionSecretsPatch,
  SavedConnection
} from '@shared/types/connection'
import type {
  ExportConnectionsRequest,
  ImportApplyRequest,
  ImportApplyResponse,
  ImportDuplicate,
  ImportFormatHint,
  ImportPreview,
  ImportPreviewItem,
  ImportWarning
} from '@shared/types/connection-transfer'
import type { SaveConnectionRequest } from '@shared/ipc-contract'
import { IpcRequestError, invalidRequest } from '../../ipc/errors'
import type { SecretStore } from '../secrets/secret-store'
import type { ConnectionStore } from './connection-store'
import { numberedName } from './connection-store'

/** A preview is kept this long, then must be read again. */
export const PREVIEW_TTL_MS = 15 * 60 * 1000
/** Most previews kept at once (the oldest are dropped). */
export const MAX_PENDING_PREVIEWS = 20

/**
 * How TLS/SSH file references of imported configurations are treated:
 * - `paths` (desktop): local paths are kept, `upload:` refs (from a server) are removed;
 * - `uploads` (server mode): only refs of existing uploads are kept, local paths removed.
 */
export type TransferFilePolicy =
  { mode: 'paths' } | { mode: 'uploads'; exists: (ref: string) => Promise<boolean> }

export interface ConnectionTransferDeps {
  store: ConnectionStore
  secrets: SecretStore
  /** Saves like `connections:save` (secrets first, `createdAt` kept on replace). */
  save: (request: SaveConnectionRequest) => Promise<SavedConnection>
  files: TransferFilePolicy
  now?: () => Date
  newId?: () => string
  ttlMs?: number
}

interface PendingEntry {
  config: ConnectionConfig
  secrets: ConnectionSecrets
  duplicate?: ImportDuplicate
}

interface Pending {
  /** Who read it: a server-mode user's sub, or '' on the desktop. */
  owner: string
  expiresAt: number
  /** Mongrove files carry appearance, group and timeout; other formats never do. */
  carriesAppearance: boolean
  entries: PendingEntry[]
}

export interface ExportContent {
  content: string
  fileName: string
  mimeType: string
  count: number
}

/** Turns parser errors into IPC errors with their i18n code. */
function transferError(error: unknown): never {
  if (error instanceof TransferError) throw new IpcRequestError(error.code, error.message)
  throw error
}

/** Same hosts (any order) and replica set, or the same connection string without user. */
export function hostKey(
  config: Pick<ConnectionConfig, 'kind' | 'uri' | 'hosts' | 'replicaSetName'>
): string {
  if (config.kind === 'uri') {
    const stripped = config.uri ? stripUriCredentials(config.uri) : null
    return `uri|${(stripped ?? config.uri ?? '').toLowerCase().replace(/\/(\?|$)/, '$1')}`
  }
  const hosts = config.hosts.map((h) => `${h.host.toLowerCase()}:${h.port}`).sort()
  return `hosts|${hosts.join(',')}|${config.replicaSetName ?? ''}`
}

function nameKey(name: string): string {
  return name.trim().toLowerCase()
}

function toPatch(secrets: ConnectionSecrets): ConnectionSecretsPatch {
  const patch: ConnectionSecretsPatch = {}
  for (const [key, value] of Object.entries(secrets) as [keyof ConnectionSecrets, string][]) {
    if (value) patch[key] = value
  }
  return patch
}

function isUploadRef(value: string): boolean {
  return value.startsWith(UPLOAD_REF_PREFIX)
}

/** YYYY-MM-DD in UTC, for file names. */
function day(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * Connection import and export (features/connection-import-export.md). Parsing is done by
 * the shared parsers; this service adds duplicates, the file policy, the pending previews
 * (secrets found in a file stay here until applied) and the saving.
 */
export class ConnectionTransferService {
  private readonly pending = new Map<string, Pending>()
  private readonly now: () => Date
  private readonly newId: () => string
  private readonly ttlMs: number

  constructor(private readonly deps: ConnectionTransferDeps) {
    this.now = deps.now ?? (() => new Date())
    this.newId = deps.newId ?? randomUUID
    this.ttlMs = deps.ttlMs ?? PREVIEW_TTL_MS
  }

  /** Parses an import and keeps it for `apply`. Never returns a secret. */
  async preview(
    text: string,
    options: { fileName?: string; format?: ImportFormatHint; owner?: string } = {}
  ): Promise<ImportPreview> {
    let parsed: ParsedImport
    try {
      parsed = parseImportText(text, options.format ?? 'auto')
    } catch (error) {
      transferError(error)
    }
    const createdAt = this.now().toISOString()
    const saved = this.deps.store.list()
    const items: ImportPreviewItem[] = []
    const entries: PendingEntry[] = []
    const problems = [...parsed.problems]
    for (const entry of parsed.entries) {
      const warnings = [...entry.warnings]
      const config = await this.applyFilePolicy(entry, warnings)
      const full: ConnectionConfig = { ...config, id: `import-${items.length + 1}`, createdAt }
      const duplicate = this.findDuplicate(full, saved)
      const item: ImportPreviewItem = { index: items.length, config: full, warnings }
      const pending: PendingEntry = { config: full, secrets: entry.secrets }
      if (duplicate) {
        item.duplicate = duplicate
        pending.duplicate = duplicate
      }
      items.push(item)
      entries.push(pending)
    }
    this.prune()
    const previewId = this.newId()
    this.pending.set(previewId, {
      owner: options.owner ?? '',
      expiresAt: this.now().getTime() + this.ttlMs,
      carriesAppearance: parsed.format === 'mongrove',
      entries
    })
    const preview: ImportPreview = { previewId, format: parsed.format, items, problems }
    if (options.fileName) preview.fileName = options.fileName
    return preview
  }

  /** Saves the chosen items of a preview; the preview is used once. */
  async apply(request: ImportApplyRequest, owner = ''): Promise<ImportApplyResponse> {
    const pending = this.pending.get(request.previewId)
    if (!pending || pending.owner !== owner || pending.expiresAt < this.now().getTime()) {
      throw new IpcRequestError(TRANSFER_ERROR_CODES.previewExpired, 'Unknown or expired preview')
    }
    for (const { index } of request.items) {
      if (index < 0 || index >= pending.entries.length) {
        throw invalidRequest('items[].index is out of range')
      }
    }
    this.pending.delete(request.previewId)

    const result: ImportApplyResponse = { imported: 0, replaced: 0, skipped: 0, connectionIds: [] }
    const chosen = new Map(request.items.map((item) => [item.index, item.action]))
    const names = this.deps.store.list().map((c) => c.name)
    const createdAt = this.now().toISOString()
    for (const [index, entry] of pending.entries.entries()) {
      const action = chosen.get(index)
      if (action === undefined) {
        result.skipped++
        continue
      }
      const config = structuredClone(entry.config)
      const patch = toPatch(entry.secrets)
      const target = entry.duplicate ? this.deps.store.get(entry.duplicate.connectionId) : undefined
      if (action === 'replace') {
        if (!target) throw invalidRequest('Only a duplicate of a saved connection can be replaced')
        config.id = target.id
        config.createdAt = target.createdAt
        // The saved name stays; so do the environment, protection, colour, group and timeout
        // unless the file carries them (a connection string never does: replacing it must
        // not silently drop the protection of a production connection).
        config.name = target.name
        if (!pending.carriesAppearance) {
          config.appearance = target.appearance
          if (target.group !== undefined) config.group = target.group
          if (target.maxTimeMS !== undefined) config.maxTimeMS = target.maxTimeMS
        }
        // The import does not carry MCP settings: keep the saved ones.
        if (target.mcp) config.mcp = target.mcp
        else delete config.mcp
      } else {
        config.id = randomUUID()
        config.createdAt = createdAt
        delete config.mcp
        if (action === 'rename') config.name = numberedName(config.name, names)
      }
      const saved = await this.deps.save({
        config: validateConnectionConfig(config),
        secrets: patch
      })
      names.push(saved.config.name)
      result.connectionIds.push(saved.config.id)
      if (action === 'replace') result.replaced++
      else result.imported++
    }
    return result
  }

  /**
   * The content of an export. `allowCredentials` is false in server mode: passwords stored on
   * the server never leave it.
   */
  exportContent(request: ExportConnectionsRequest, allowCredentials: boolean): ExportContent {
    if (request.includeCredentials && (!allowCredentials || request.format !== 'uriList')) {
      throw new IpcRequestError(
        TRANSFER_ERROR_CODES.credentialsNotAllowed,
        'Passwords cannot be exported here'
      )
    }
    for (const id of request.connectionIds) this.deps.store.require(id)
    const wanted = new Set(request.connectionIds)
    const configs = this.deps.store.list().filter((config) => wanted.has(config.id))
    const now = this.now()
    if (request.format === 'mongrove') {
      return {
        content: buildMongroveFile(configs, now),
        fileName: `mongrove-connections-${day(now)}.json`,
        mimeType: 'application/json',
        count: configs.length
      }
    }
    const credentialsOf = request.includeCredentials
      ? (config: ConnectionConfig): ExportCredentials => {
          const { password, awsSessionToken } = this.deps.secrets.get(config.id)
          const credentials: ExportCredentials = {}
          if (password !== undefined) credentials.password = password
          if (awsSessionToken !== undefined) credentials.awsSessionToken = awsSessionToken
          return credentials
        }
      : undefined
    return {
      content: buildUriList(configs, credentialsOf),
      fileName: `mongrove-connections-${day(now)}.txt`,
      mimeType: 'text/plain',
      count: configs.length
    }
  }

  private findDuplicate(
    config: ConnectionConfig,
    saved: readonly ConnectionConfig[]
  ): ImportDuplicate | undefined {
    const byName = saved.find((c) => nameKey(c.name) === nameKey(config.name))
    if (byName) return { connectionId: byName.id, name: byName.name, by: 'name' }
    const key = hostKey(config)
    const byHost = saved.find((c) => hostKey(c) === key)
    if (byHost) return { connectionId: byHost.id, name: byHost.name, by: 'host' }
    return undefined
  }

  /** Removes file references that cannot be used here (see `TransferFilePolicy`). */
  private async applyFilePolicy(
    entry: ParsedEntry,
    warnings: ImportWarning[]
  ): Promise<ParsedEntry['config']> {
    const config = structuredClone(entry.config)
    const usable = async (value: string): Promise<boolean> => {
      if (this.deps.files.mode === 'paths') return !isUploadRef(value)
      return isUploadRef(value) && (await this.deps.files.exists(value))
    }
    const drop = (field: string): void =>
      addWarning(warnings, { code: 'fileDropped', detail: field })
    if (config.tls.caFile !== undefined && !(await usable(config.tls.caFile))) {
      delete config.tls.caFile
      drop('tls.caFile')
    }
    if (config.tls.certificateFile !== undefined && !(await usable(config.tls.certificateFile))) {
      delete config.tls.certificateFile
      drop('tls.certificateFile')
    }
    if (
      config.tls.keyFile !== undefined &&
      (config.tls.certificateFile === undefined || !(await usable(config.tls.keyFile)))
    ) {
      delete config.tls.keyFile
      drop('tls.keyFile')
    }
    if (config.ssh.privateKeyFile !== undefined && !(await usable(config.ssh.privateKeyFile))) {
      delete config.ssh.privateKeyFile
      drop('ssh.privateKeyFile')
    }
    if (config.ssh.enabled && config.ssh.auth === 'privateKey' && !config.ssh.privateKeyFile) {
      config.ssh.enabled = false
      addWarning(warnings, { code: 'sshDisabled' })
    }
    return config
  }

  private prune(): void {
    const now = this.now().getTime()
    for (const [id, pending] of this.pending) {
      if (pending.expiresAt < now) this.pending.delete(id)
    }
    while (this.pending.size >= MAX_PENDING_PREVIEWS) {
      const oldest = this.pending.keys().next().value
      if (oldest === undefined) break
      this.pending.delete(oldest)
    }
  }
}
