/**
 * Pieces shared by the import parsers (features/connection-import-export.md). Pure: runs in
 * main, in the server and in tests.
 */
import type { ConnectionConfig, ConnectionSecrets } from '../../types/connection'
import { requiresPassword } from '../auth-mechanisms'
import type { ImportFormat, ImportProblem, ImportWarning } from '../../types/connection-transfer'

/** Error codes (namespace `errors`) of import and export. */
export const TRANSFER_ERROR_CODES = {
  tooLarge: 'errors:transfer.tooLarge',
  tooMany: 'errors:transfer.tooMany',
  invalidJson: 'errors:transfer.invalidJson',
  notMongroveFile: 'errors:transfer.notMongroveFile',
  unsupportedVersion: 'errors:transfer.unsupportedVersion',
  invalidEntry: 'errors:transfer.invalidEntry',
  noHost: 'errors:transfer.noHost',
  previewExpired: 'errors:transfer.previewExpired',
  credentialsNotAllowed: 'errors:transfer.credentialsNotAllowed',
  unreadableFile: 'errors:transfer.unreadableFile',
  unwritableFile: 'errors:transfer.unwritableFile'
} as const

export type TransferErrorCode = (typeof TRANSFER_ERROR_CODES)[keyof typeof TRANSFER_ERROR_CODES]

/** Thrown by the parsers when the whole input is unusable. */
export class TransferError extends Error {
  override readonly name = 'TransferError'

  constructor(
    readonly code: TransferErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** A configuration read from a file, before it gets an id. */
export type ImportedConfig = Omit<ConnectionConfig, 'id' | 'createdAt'>

export interface ParsedEntry {
  config: ImportedConfig
  /** Secrets found in the source (connection-string passwords only). */
  secrets: ConnectionSecrets
  warnings: ImportWarning[]
}

export interface ParsedImport {
  format: ImportFormat
  entries: ParsedEntry[]
  problems: ImportProblem[]
}

/** Placeholder id used to validate a configuration that has no id yet. */
export const PLACEHOLDER_ID = 'import-placeholder'

/** Adds a warning once (same code and detail). */
export function addWarning(warnings: ImportWarning[], warning: ImportWarning): void {
  if (!warnings.some((w) => w.code === warning.code && w.detail === warning.detail)) {
    warnings.push(warning)
  }
}

/** Warnings for secrets that a saved configuration needs but the import does not bring. */
export function missingSecretWarnings(
  config: ImportedConfig,
  secrets: ConnectionSecrets
): ImportWarning[] {
  const warnings: ImportWarning[] = []
  if (requiresPassword(config.auth) && !secrets.password) {
    warnings.push({ code: 'passwordMissing' })
  }
  if (config.ssh.enabled && config.ssh.auth === 'password' && !secrets.sshPassword) {
    warnings.push({ code: 'sshPasswordMissing' })
  }
  return warnings
}

/** Removes a UTF-8 byte order mark. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}
