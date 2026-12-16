import {
  HISTORY_EXPORT_FORMAT,
  HISTORY_EXPORT_VERSION,
  type HistoryEntry,
  type HistoryExportFile
} from '@shared/types/history'

/** File name proposed when exporting (not translated: a file name). */
export const HISTORY_EXPORT_FILE_NAME = 'mongrove-history.json'

export function buildExportFile(
  entries: readonly HistoryEntry[],
  now: Date = new Date()
): HistoryExportFile {
  return {
    format: HISTORY_EXPORT_FORMAT,
    version: HISTORY_EXPORT_VERSION,
    exportedAt: now.toISOString(),
    entries: [...entries]
  }
}

/**
 * The entries of an exported file (or of a bare JSON array of entries), or null when the
 * text is not one. Each entry is validated again by main.
 */
export function parseImportFile(text: string): unknown[] | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (Array.isArray(value)) return value as unknown[]
  if (typeof value !== 'object' || value === null) return null
  const file = value as Record<string, unknown>
  if (file['format'] !== HISTORY_EXPORT_FORMAT || !Array.isArray(file['entries'])) return null
  return file['entries'] as unknown[]
}

/** Starts a download of `text` as a JSON file (browser and Electron). */
export function downloadJson(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoked later: the download reads the blob asynchronously.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
