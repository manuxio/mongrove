/**
 * Pure model of the import dialog (features/import-export.md, "Import dialog").
 */
import {
  DEFAULT_IMPORT_OPTIONS,
  MAX_UPSERT_KEYS,
  type DataFormat,
  type FileRef,
  type ImportOptions,
  type ImportPreviewRequest,
  type ImportRequest
} from '@shared/types/import-export'

/** Where the import dialog was opened from. */
export interface ImportInit {
  connectionId: string
  database?: string
  collection?: string
  /**
   * Opened from a tab: its lock decides (true = locked). Absent: the tree's database-changes
   * lock of the connection decides.
   */
  tabReadOnly?: boolean
}

/** The chosen file: its reference for main and the name shown. */
export interface ChosenFile {
  ref: FileRef
  name: string
  size?: number
}

export interface ImportDraft {
  file: ChosenFile | null
  metadataFile: ChosenFile | null
  format: DataFormat
  database: string
  collection: string
  options: ImportOptions
  /** Upsert keys as typed (comma-separated). */
  keysText: string
  /** dropInsert: the confirmation checkbox. */
  dropConfirmed: boolean
  /** dropInsert on typed-confirmation connections: the typed name. */
  confirmName: string
}

export function initialImportDraft(init: ImportInit): ImportDraft {
  return {
    file: null,
    metadataFile: null,
    format: 'json',
    database: init.database ?? '',
    collection: init.collection ?? '',
    options: { ...DEFAULT_IMPORT_OPTIONS, upsertKeys: [...DEFAULT_IMPORT_OPTIONS.upsertKeys] },
    keysText: DEFAULT_IMPORT_OPTIONS.upsertKeys.join(', '),
    dropConfirmed: false,
    confirmName: ''
  }
}

/** Upsert keys from the typed text: trimmed, unique, non-empty; `_id` when empty. */
export function parseKeys(text: string): string[] {
  const keys = [...new Set(text.split(',').map((key) => key.trim()))].filter((key) => key !== '')
  return keys.length === 0 ? ['_id'] : keys.slice(0, MAX_UPSERT_KEYS)
}

export function buildImportPreviewRequest(draft: ImportDraft): ImportPreviewRequest | null {
  if (!draft.file) return null
  const { delimiter, header, types, ignoreEmpty } = draft.options
  return {
    file: draft.file.ref,
    format: draft.format,
    options: { delimiter, header, types, ignoreEmpty }
  }
}

export type ImportBlocker =
  'noFile' | 'noTarget' | 'locked' | 'dropNotConfirmed' | 'nameNotTyped' | null

/** Why Import cannot run now, or null. */
export function importBlocker(
  draft: ImportDraft,
  { locked, typedConfirmation }: { locked: boolean; typedConfirmation: boolean }
): ImportBlocker {
  if (!draft.file) return 'noFile'
  if (draft.database.trim() === '' || draft.collection.trim() === '') return 'noTarget'
  if (locked) return 'locked'
  if (draft.options.mode === 'dropInsert') {
    if (!draft.dropConfirmed) return 'dropNotConfirmed'
    if (typedConfirmation && draft.confirmName !== draft.collection) return 'nameNotTyped'
  }
  return null
}

export function buildImportRequest(
  connectionId: string,
  draft: ImportDraft,
  typedConfirmation: boolean
): ImportRequest | null {
  if (!draft.file) return null
  const options: ImportOptions = {
    ...draft.options,
    upsertKeys: parseKeys(draft.keysText),
    restoreIndexes: draft.format === 'bson' && draft.options.restoreIndexes
  }
  return {
    connectionId,
    database: draft.database.trim(),
    collection: draft.collection.trim(),
    file: draft.file.ref,
    ...(draft.format === 'bson' && draft.metadataFile
      ? { metadataFile: draft.metadataFile.ref }
      : {}),
    format: draft.format,
    options,
    ...(options.mode === 'dropInsert' && typedConfirmation
      ? { confirmName: draft.confirmName }
      : {})
  }
}

/** Base name of a desktop path (either separator). */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}
