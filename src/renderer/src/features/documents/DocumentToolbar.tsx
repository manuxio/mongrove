import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { ToolbarGroup } from '@renderer/components/ui/Toolbar'
import { AddDocumentIcon, EditIcon, TrashIcon, ViewIcon } from '../results/icons'
import type { CommitSummary } from './pending-changes'

export interface DocumentToolbarProps {
  /** The tab is unlocked. */
  editable: boolean
  selectedCount: number
  /** Selected documents that have an `_id` (only those can be deleted). */
  deletableCount: number
  pendingCount: number
  lastCommit: CommitSummary | null
  committing: boolean
  onAdd: () => void
  onEdit: () => void
  onView: () => void
  onDelete: () => void
  onCommit: () => void
  onDiscard: () => void
}

/**
 * Document actions of the Result toolbar (features/document-editing.md, *Document
 * toolbar*): Add, Edit and Commit / Discard only while unlocked; View always; Delete always,
 * disabled while locked.
 */
export function DocumentToolbar(props: DocumentToolbarProps): React.JSX.Element {
  const { t } = useTranslation('documents')
  const { editable, selectedCount, pendingCount } = props
  const one = selectedCount === 1
  return (
    <ToolbarGroup>
      {editable && (
        <IconButton
          label={t('toolbar.add')}
          title={t('toolbar.addTooltip')}
          aria-keyshortcuts="Control+N"
          onClick={props.onAdd}
        >
          <AddDocumentIcon />
        </IconButton>
      )}
      {editable && (
        <IconButton
          label={t('toolbar.edit')}
          title={t('toolbar.editTooltip')}
          aria-keyshortcuts="Enter"
          onClick={props.onEdit}
          disabled={!one}
        >
          <EditIcon />
        </IconButton>
      )}
      <IconButton label={t('toolbar.view')} onClick={props.onView} disabled={!one}>
        <ViewIcon />
      </IconButton>
      {editable ? (
        <IconButton
          label={t('toolbar.delete')}
          title={t('toolbar.deleteTooltip')}
          aria-keyshortcuts="Delete"
          onClick={props.onDelete}
          disabled={props.deletableCount === 0}
        >
          <TrashIcon />
        </IconButton>
      ) : (
        // Shown while locked too, so it can be found; the span carries the tooltip (a
        // disabled button gets no pointer events).
        <span className="inline-flex" title={t('toolbar.deleteLocked')}>
          <IconButton label={t('toolbar.delete')} title={t('toolbar.deleteLocked')} disabled>
            <TrashIcon />
          </IconButton>
        </span>
      )}
      {editable && pendingCount > 0 && (
        <>
          <Button
            variant="primary"
            size="sm"
            className="ml-2"
            onClick={props.onCommit}
            disabled={props.committing}
          >
            {t('toolbar.commit', { count: pendingCount })}
          </Button>
          <Button variant="subtle" size="sm" onClick={props.onDiscard} disabled={props.committing}>
            {t('toolbar.discard')}
          </Button>
        </>
      )}
      {props.lastCommit && (
        <span
          role="status"
          className={`ml-1 text-ui-sm ${props.lastCommit.failed > 0 ? 'text-danger' : 'text-fg-muted'}`}
        >
          {props.lastCommit.failed > 0
            ? t('toolbar.commitPartial', {
                saved: props.lastCommit.saved,
                failed: props.lastCommit.failed
              })
            : t('toolbar.commitDone', { count: props.lastCommit.saved })}
        </span>
      )}
    </ToolbarGroup>
  )
}
