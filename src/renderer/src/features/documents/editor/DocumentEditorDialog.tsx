/**
 * The document editor (features/document-editing.md, mockup 10): Fields / JSON / Changes.
 *
 * STUB: props fixed by the integration; implementation pending.
 */
import type { Environment } from '@shared/types/connection'

export type DocumentEditorMode = 'add' | 'edit' | 'view'

export interface DocumentEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: DocumentEditorMode
  /** Shown in the header with the `_id`. */
  database: string
  collection: string
  environment: Environment
  /** The document as read (decoded BSON values); `{}` for `add`. */
  document: Record<string, unknown>
  /**
   * Saves the edited document (insert for `add`, guarded replace for `edit`). May reject
   * with an IPC error, shown in the dialog footer; the dialog closes when it resolves.
   */
  onSave: (edited: Record<string, unknown>) => Promise<void>
}

export function DocumentEditorDialog(props: DocumentEditorDialogProps): React.JSX.Element | null {
  void props
  return null
}
