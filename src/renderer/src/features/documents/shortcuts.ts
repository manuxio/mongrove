/**
 * Keyboard shortcuts of the Result tab (features/document-editing.md, *Document toolbar*):
 * pure, so they are unit-tested directly.
 */

export type ResultKeyAction = 'add' | 'open' | 'delete' | 'deleteLocked' | null

export interface ResultKeyEvent {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

export interface ResultKeyContext {
  /** The tab is unlocked. */
  editable: boolean
  /** Exactly one document is selected. */
  oneSelected: boolean
  /** Selected documents that can be deleted (they have an `_id`). */
  deletable: number
  /** The key comes from a button or link (Enter activates it instead). */
  fromButton: boolean
}

/**
 * What a key does in the Result tab: Ctrl+N adds, Enter opens the selected document,
 * Delete deletes the selection (or, while locked, says how to unlock).
 */
export function resultKeyAction(event: ResultKeyEvent, context: ResultKeyContext): ResultKeyAction {
  if (event.altKey) return null
  const ctrl = event.ctrlKey || event.metaKey
  if (ctrl && !event.shiftKey && event.key.toLowerCase() === 'n') {
    return context.editable ? 'add' : null
  }
  if (ctrl) return null
  if (event.key === 'Enter' && !event.shiftKey && context.oneSelected && !context.fromButton) {
    return 'open'
  }
  if (event.key === 'Delete' && context.deletable > 0) {
    return context.editable ? 'delete' : 'deleteLocked'
  }
  return null
}
