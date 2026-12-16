/**
 * Where pastes and dropped files come from (features/paste-documents.md, *User experience*):
 * Ctrl+V on a collection tab, its results or the collection node of the tree; *Paste
 * documents* in a context menu; a `.json` / `.txt` file dropped on a collection.
 */
import type { CollectionRef } from '@shared/types/explorer'
import { openPasteDialog } from './paste-store'

/** Largest dropped file read into the dialog; bigger files belong to the Import wizard. */
export const MAX_DROPPED_BYTES = 64 * 1024 * 1024

const PASTE_EXTENSIONS = /\.(json|jsonl|ndjson|txt)$/i

/** The event comes from a field that takes text itself (Ctrl+V must paste into it). */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return (
    target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !==
    null
  )
}

/**
 * Ctrl+V outside text fields opens the dialog with the clipboard text. Returns true when the
 * paste was taken.
 */
export function handlePasteEvent(
  event: React.ClipboardEvent,
  target: CollectionRef,
  tabId?: string
): boolean {
  if (event.defaultPrevented || isTextField(event.target)) return false
  const text = event.clipboardData.getData('text/plain')
  if (text.trim() === '') return false
  event.preventDefault()
  openPasteDialog({ target, text, ...(tabId ? { tabId } : {}) })
  return true
}

/**
 * *Paste documents* from a menu: reads the clipboard when the browser allows it, otherwise
 * opens the dialog empty so the text can be pasted into it.
 */
export async function pasteFromClipboard(target: CollectionRef, tabId?: string): Promise<void> {
  let text = ''
  try {
    // Reading needs a secure context (and may be refused); the dialog takes Ctrl+V anyway.
    // eslint-disable-next-line no-restricted-properties -- read-only, guarded, with a fallback
    const clipboard = window.isSecureContext ? navigator.clipboard : undefined
    if (typeof clipboard?.readText === 'function') text = await clipboard.readText()
  } catch {
    text = ''
  }
  openPasteDialog({ target, text, ...(tabId ? { tabId } : {}) })
}

/** A drag that carries files (not a dragged tab or text). */
export function draggingFiles(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer.types).includes('Files')
}

/** Files that can be pasted: `.json`, `.jsonl`, `.ndjson`, `.txt` or any text type. */
export function pastableFiles(files: readonly File[]): File[] {
  return files.filter((file) => PASTE_EXTENSIONS.test(file.name) || file.type.startsWith('text/'))
}

/**
 * Drop of files on a collection: their text (joined by a new line) opens the dialog. Returns
 * false when nothing could be pasted.
 */
export async function dropFiles(
  event: React.DragEvent,
  target: CollectionRef,
  tabId?: string
): Promise<boolean> {
  const files = pastableFiles(Array.from(event.dataTransfer.files))
  if (files.length === 0) return false
  const size = files.reduce((total, file) => total + file.size, 0)
  if (size > MAX_DROPPED_BYTES) {
    openPasteDialog({
      target,
      text: '',
      fileName: files.map((file) => file.name).join(', '),
      ...(tabId ? { tabId } : {}),
      tooLarge: true
    })
    return true
  }
  const texts = await Promise.all(files.map((file) => file.text()))
  openPasteDialog({
    target,
    text: texts.join('\n'),
    fileName: files.map((file) => file.name).join(', '),
    ...(tabId ? { tabId } : {})
  })
  return true
}
