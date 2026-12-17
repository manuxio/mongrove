/**
 * Mongrove connections file (features/connection-import-export.md): connection
 * configurations without ids, dates, MCP settings and, by construction, without secrets.
 */
import { ConnectionValidationError, validateConnectionConfig } from '../validate'
import type { ConnectionConfig } from '../../types/connection'
import {
  MAX_IMPORT_CONNECTIONS,
  MONGROVE_FILE_FORMAT,
  MONGROVE_FILE_VERSION,
  type ImportProblem
} from '../../types/connection-transfer'
import {
  PLACEHOLDER_ID,
  TRANSFER_ERROR_CODES,
  TransferError,
  missingSecretWarnings,
  type ImportedConfig,
  type ParsedEntry,
  type ParsedImport
} from './common'

/** One entry of the file: a configuration without the machine-specific fields. */
export type MongroveFileEntry = Omit<
  ConnectionConfig,
  'id' | 'createdAt' | 'lastConnectedAt' | 'mcp'
>

export interface MongroveFile {
  format: typeof MONGROVE_FILE_FORMAT
  version: typeof MONGROVE_FILE_VERSION
  exportedAt: string
  connections: MongroveFileEntry[]
}

/** The file entry of a configuration (a fresh object: no id, dates or MCP settings). */
export function toFileEntry(config: ConnectionConfig): MongroveFileEntry {
  const copy: Partial<ConnectionConfig> = structuredClone(config)
  delete copy.id
  delete copy.createdAt
  delete copy.lastConnectedAt
  delete copy.mcp
  return copy as MongroveFileEntry
}

/** The JSON text of a Mongrove connections file. */
export function buildMongroveFile(configs: readonly ConnectionConfig[], now: Date): string {
  const file: MongroveFile = {
    format: MONGROVE_FILE_FORMAT,
    version: MONGROVE_FILE_VERSION,
    exportedAt: now.toISOString(),
    connections: configs.map(toFileEntry)
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

export function isMongroveFile(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { format?: unknown }).format === MONGROVE_FILE_FORMAT
  )
}

/**
 * Validates an imported configuration like a saved one (placeholder id and date) and
 * returns it without id and date. Throws `ConnectionValidationError`.
 */
export function validateImportedConfig(raw: unknown): ImportedConfig {
  const source =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {}
  const candidate = {
    ...source,
    id: PLACEHOLDER_ID,
    createdAt: new Date(0).toISOString(),
    lastConnectedAt: undefined,
    mcp: undefined
  }
  // Files written by older versions may keep TLS and authentication options in a connection
  // string: they move to the settings (and the file rules), secrets in it are discarded.
  const config: Partial<ConnectionConfig> = validateConnectionConfig(candidate, {
    legacyUri: 'import'
  })
  delete config.id
  delete config.createdAt
  delete config.lastConnectedAt
  delete config.mcp
  return config as ImportedConfig
}

/** Parses an already decoded Mongrove file. */
export function parseMongroveFile(value: unknown): ParsedImport {
  if (!isMongroveFile(value)) {
    throw new TransferError(TRANSFER_ERROR_CODES.notMongroveFile, 'Not a Mongrove file')
  }
  const file = value as { version?: unknown; connections?: unknown }
  if (typeof file.version !== 'number' || file.version > MONGROVE_FILE_VERSION) {
    throw new TransferError(TRANSFER_ERROR_CODES.unsupportedVersion, 'Unsupported version')
  }
  const list = Array.isArray(file.connections) ? file.connections : []
  if (list.length > MAX_IMPORT_CONNECTIONS) {
    throw new TransferError(TRANSFER_ERROR_CODES.tooMany, 'Too many connections')
  }
  const entries: ParsedEntry[] = []
  const problems: ImportProblem[] = []
  list.forEach((raw: unknown, i) => {
    try {
      const config = validateImportedConfig(raw)
      // Secrets are never read from the file, even if someone added them by hand.
      entries.push({ config, secrets: {}, warnings: missingSecretWarnings(config, {}) })
    } catch (error) {
      if (!(error instanceof ConnectionValidationError)) throw error
      problems.push({ code: TRANSFER_ERROR_CODES.invalidEntry, entry: i + 1, detail: error.path })
    }
  })
  return { format: 'mongrove', entries, problems }
}
