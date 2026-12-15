import { useTranslation } from 'react-i18next'
import type { Environment } from '@shared/types/connection'
import type { CollectionRef } from '@shared/types/explorer'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { discardPending } from './actions'
import { AddFieldDialog } from './AddFieldDialog'
import { ConflictDialog } from './ConflictDialog'
import { DeleteDocumentsDialog } from './DeleteDocumentsDialog'
import { DocumentEditorDialog } from './editor/DocumentEditorDialog'
import { pendingCount } from './pending-changes'
import { useDocumentsTab } from './store'
import type { DocumentEditing } from './useDocumentEditing'

interface DocumentDialogsProps {
  tabId: string
  target: CollectionRef
  environment: Environment
  typedConfirmation: boolean
  editing: DocumentEditing
}

/** The dialogs of the Result tab: editor, delete, add field, conflict, discard. */
export function DocumentDialogs({
  tabId,
  target,
  environment,
  typedConfirmation,
  editing
}: DocumentDialogsProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  const count = pendingCount(useDocumentsTab(tabId).pending)
  const { editor } = editing
  return (
    // Dialogs render in portals, but React bubbles their key events through this tree: keep
    // them away from the view's and the query tab's shortcuts (Enter, Delete, Ctrl+Enter…).
    <div className="contents" onKeyDown={(event) => event.stopPropagation()}>
      {editor && (
        <DocumentEditorDialog
          open
          onOpenChange={(open) => {
            if (!open) editing.closeEditor()
          }}
          mode={editor.mode}
          database={target.database}
          collection={target.collection}
          environment={environment}
          document={editor.document}
          onSave={editing.saveEditor}
        />
      )}
      <DeleteDocumentsDialog
        open={editing.deleting !== null}
        onOpenChange={(open) => {
          if (!open) editing.setDeleting(null)
        }}
        database={target.database}
        collection={target.collection}
        ids={editing.deleteIds}
        typedConfirmation={typedConfirmation}
        onConfirm={editing.confirmDelete}
      />
      <AddFieldDialog
        request={editing.addField}
        onOpenChange={(open) => {
          if (!open) editing.closeAddField()
        }}
        onAdd={editing.confirmAddField}
      />
      <ConflictDialog kind={editing.conflict} onChoose={editing.chooseConflict} />
      <ConfirmDialog
        open={editing.discarding}
        onOpenChange={editing.setDiscarding}
        title={t('discard.title')}
        message={t('discard.message', { count })}
        confirmLabel={t('discard.confirm')}
        danger
        onConfirm={() => discardPending(tabId)}
      />
    </div>
  )
}
