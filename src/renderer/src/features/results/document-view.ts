/**
 * What the tree and table views need to select and edit documents (features/
 * document-editing.md). Absent for views of other data (the raw explain output): those only
 * copy.
 */
import type { BulkKind } from '@shared/types/bulk'
import type { ClickModifiers } from '../documents/selection'

export interface DocumentViewHandlers {
  /** Indexes (in the page) of the selected documents. */
  selected: ReadonlySet<number>
  onSelect: (index: number, modifiers: ClickModifiers) => void
  onSelectAll: () => void
  /** The tab is unlocked: values can be edited in place. */
  editable: boolean
  /** Changed paths of a document (see `markedPaths`), or undefined when unchanged. */
  markers: (index: number) => ReadonlySet<string> | undefined
  /** Translated error of a document whose commit failed, or null. */
  rootError: (index: number) => string | null
  /** Confirms an inline edit of a value. */
  onEditValue: (index: number, path: readonly string[], value: unknown) => void
  /** Opens the document editor (Edit when unlocked, View when locked). */
  onOpenDocument: (index: number) => void
  /** Confirms an inline rename of a field (the new key is valid). */
  onRenameField: (index: number, path: readonly string[], newKey: string) => void
  onRemoveField: (index: number, path: readonly string[]) => void
  /** Asks for the key and value of a field to add after `path`. */
  onAddFieldAfter: (index: number, path: readonly string[]) => void
  /** Selected documents that can be deleted (they have an `_id`). */
  deletableCount: number
  /** Deletes the selection after confirmation (while locked: says how to unlock). */
  onDelete: () => void
  /**
   * Opens the bulk change editor on the selected documents (features/bulk-changes.md);
   * absent where bulk changes do not apply.
   */
  onBulk?: (kind: BulkKind) => void
  /** The documents a copy of document `index` refers to: the selection when it includes it. */
  documentsForCopy: (index: number) => unknown[]
}

/** Shortcut checks shared by the views. */
export function isCtrl(event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey
}

/**
 * True when a key event comes from a text field (inline editor) or from a menu or dialog
 * rendered in a portal (React still bubbles those through the view): views ignore it.
 */
export function fromField(event: { target: EventTarget | null }): boolean {
  const target = event.target
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target.closest(
      'input, textarea, select, [data-inline-editor], [role="menu"], [role="dialog"], [role="listbox"]'
    ) !== null
  )
}
