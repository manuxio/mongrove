/**
 * Connection import and export (features/connection-import-export.md). Shared by main, the
 * server and the renderer. Secrets never appear in these types: passwords found in an
 * imported file stay in the main process until the import is applied.
 */
import type { ConnectionConfig } from './connection'

/** Formats that can be imported. */
export const IMPORT_FORMATS = ['uriList', 'mongrove', 'studio3t'] as const
export type ImportFormat = (typeof IMPORT_FORMATS)[number]

/** `auto` detects the format from the content. */
export type ImportFormatHint = ImportFormat | 'auto'

/** Formats that can be exported. */
export const EXPORT_FORMATS = ['mongrove', 'uriList'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** Largest file or pasted text accepted for an import, in bytes (UTF-8). */
export const MAX_IMPORT_BYTES = 1024 * 1024
/** Most connections read from one import. */
export const MAX_IMPORT_CONNECTIONS = 500
/** Most connections in one export request. */
export const MAX_EXPORT_CONNECTIONS = 5000

/** Marker of a Mongrove connections file. */
export const MONGROVE_FILE_FORMAT = 'mongrove-connections'
export const MONGROVE_FILE_VERSION = 1

export const IMPORT_WARNING_CODES = [
  /** A user name without password: the password is asked for on first connection. */
  'passwordMissing',
  /** SSH password authentication without password: asked for on first connection. */
  'sshPasswordMissing',
  /** The source had an SSH key passphrase, which is never imported. */
  'sshPassphraseMissing',
  /** The source had a TLS key passphrase, which is never imported. */
  'tlsPassphraseMissing',
  /** The connection string contained a password: it is stored encrypted. */
  'passwordIncluded',
  /** Options that are not kept; `detail` lists them. */
  'unsupportedOption',
  /** Authentication method not supported; `detail` is the method. Imported without auth. */
  'unsupportedAuth',
  /** A TLS/SSH file that cannot be used here was removed; `detail` is the field. */
  'fileDropped',
  /** The SSH tunnel was turned off because its private key file was removed. */
  'sshDisabled'
] as const
export type ImportWarningCode = (typeof IMPORT_WARNING_CODES)[number]

export interface ImportWarning {
  code: ImportWarningCode
  /** Data (option names, a method, a field), not translated. */
  detail?: string
}

/** A saved connection that an imported one duplicates. */
export interface ImportDuplicate {
  connectionId: string
  name: string
  /** Same name (case-insensitive), or same hosts / connection string. */
  by: 'name' | 'host'
}

export interface ImportPreviewItem {
  /** Position in the preview, used by `apply`. */
  index: number
  /** The configuration that would be saved (placeholder id, never a secret). */
  config: ConnectionConfig
  warnings: ImportWarning[]
  duplicate?: ImportDuplicate
}

/** A line (connection strings) or an entry (JSON files) that could not be read. */
export interface ImportProblem {
  /** i18n error code (`errors:…`). */
  code: string
  /** 1-based line of a connection-string list. */
  line?: number
  /** 1-based entry of a JSON file. */
  entry?: number
  /** Data (a field path), not translated. */
  detail?: string
}

export interface ImportPreview {
  /** Opaque id to pass to `apply`; expires after a while and is used once. */
  previewId: string
  format: ImportFormat
  /** Base name of the file read, if any. */
  fileName?: string
  items: ImportPreviewItem[]
  problems: ImportProblem[]
}

export interface ConnectionImportPreviewRequest {
  text: string
  fileName?: string
  format?: ImportFormatHint
}

export interface ImportOpenFileRequest {
  format?: ImportFormatHint
}

/**
 * What to do with an item: `import` as it is, `rename` (import as a copy with a numbered
 * name) or `replace` the duplicate. Items not listed are skipped.
 */
export const IMPORT_ACTIONS = ['import', 'rename', 'replace'] as const
export type ImportAction = (typeof IMPORT_ACTIONS)[number]

export interface ImportApplyRequest {
  previewId: string
  items: { index: number; action: ImportAction }[]
}

export interface ImportApplyResponse {
  imported: number
  replaced: number
  skipped: number
  /** Ids of the connections created or replaced, in preview order. */
  connectionIds: string[]
}

export interface ExportConnectionsRequest {
  connectionIds: string[]
  format: ExportFormat
  /** Connection strings only, desktop app only: write the stored passwords. */
  includeCredentials: boolean
}

export type ExportConnectionsResponse =
  /** Desktop: written where the user chose. */
  | { status: 'saved'; count: number; fileName: string }
  /** Desktop: the save dialog was cancelled. */
  | { status: 'cancelled' }
  /** Server mode: the browser downloads `content`. */
  | { status: 'download'; count: number; fileName: string; content: string; mimeType: string }
