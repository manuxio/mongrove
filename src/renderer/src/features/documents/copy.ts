/**
 * Copy actions of the data views (features/document-editing.md, *Copy*): text in the format
 * chosen in Settings › Query › Copy format, plus the internal copy with the exact values.
 */
import {
  fieldPathText,
  formatDocumentArray,
  formatDocuments,
  formatValue
} from '@shared/documents/copy-format'
import type { CopyFormat } from '@shared/types/documents'
import { copyText } from '@renderer/lib/clipboard'
import { useSettingsStore } from '../settings/settings-store'
import { rememberCopy } from './internal-clipboard'

/** Settings › Query › Copy format (shell syntax when unset). */
export function currentCopyFormat(): CopyFormat {
  return useSettingsStore.getState().settings?.query.copyFormat ?? 'shell'
}

function write(text: string, values: readonly unknown[] | null): void {
  if (values) rememberCopy(text, values)
  copyText(text).catch(() => {
    // Clipboard access can be refused (window not focused); nothing else to do.
  })
}

/** Documents separated by a blank line. */
export function copyDocuments(documents: readonly unknown[]): void {
  if (documents.length === 0) return
  write(formatDocuments(documents, currentCopyFormat()), documents)
}

export function copyDocumentArray(documents: readonly unknown[]): void {
  if (documents.length === 0) return
  write(formatDocumentArray(documents, currentCopyFormat()), documents)
}

export function copyValue(value: unknown): void {
  write(formatValue(value, currentCopyFormat()), [value])
}

export function copyKey(key: string): void {
  write(key, null)
}

export function copyFieldPath(path: readonly string[]): void {
  write(fieldPathText(path), null)
}

/** The `_id` of a document, when it has one. */
export function copyId(document: unknown): void {
  if (document !== null && typeof document === 'object' && '_id' in document) {
    copyValue((document as Record<string, unknown>)['_id'])
  }
}
