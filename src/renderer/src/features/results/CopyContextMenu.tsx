import { useRef, type ReactNode } from 'react'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from '../../components/ui/menu'
import {
  copyDocumentArray,
  copyDocuments,
  copyFieldPath,
  copyId,
  copyKey,
  copyValue
} from '../documents/copy'
import type { BulkKind } from '@shared/types/bulk'
import { isPlainObject } from './bson-types'

/** What a right-click refers to: a value, the document containing it and its key. */
export interface CopyTarget {
  value: unknown
  document: unknown
  /** Field name or array index; null for a whole document. */
  key: string | null
  /** Path from the document's root (`[]` for the document itself). */
  path: readonly string[]
  /** Index of the document in the page (or of the root in the view). */
  rootIndex: number
}

/** Editing actions on the target (pending inline changes); absent while locked. */
export interface EditTargetActions {
  edit?: () => void
  /** Rename the field in place; absent when it cannot be renamed. */
  rename?: () => void
  /** Why *Rename field* is disabled (tooltip), e.g. for `_id`. */
  renameBlocked?: string
  remove?: () => void
  addAfter?: () => void
}

/** *Delete document(s)…* of the menu: the selection, disabled while locked. */
export interface DeleteTargetAction {
  count: number
  enabled: boolean
  run: () => void
  /** *Update selected (N)…* / *Delete selected (N)…*: the bulk change editor. */
  bulk?: (kind: BulkKind) => void
}

interface CopyContextMenuProps {
  /** The last right-clicked item; set by the rows in their `onContextMenu`. */
  target: CopyTarget | null
  /** Documents a document copy refers to (the selection); default: the target's document. */
  documentsFor?: (target: CopyTarget) => unknown[]
  edit?: EditTargetActions | null
  /** Shown for views of documents (also while locked, disabled). */
  remove?: DeleteTargetAction | null
  children: ReactNode
}

/**
 * Context menu of the data views: copy document(s), as a JSON array, value, key, field
 * path, `_id` (Settings › Query › Copy format), then the editing actions when unlocked. One
 * menu wraps the whole view; rows record the target before the menu opens.
 */
export function CopyContextMenu({
  target,
  documentsFor,
  edit,
  remove,
  children
}: CopyContextMenuProps): React.JSX.Element {
  const { t } = useTranslation(['results', 'documents', 'bulk'])
  // An inline editor opened from the menu keeps the focus when the menu closes.
  const keepFocus = useRef(false)
  const documents = target ? (documentsFor?.(target) ?? [target.document]) : []
  const targetDocument = target?.document
  const hasId = isPlainObject(targetDocument) && '_id' in targetDocument
  const item = (
    label: string,
    onSelect: (() => void) | null,
    options: { title?: string; opensEditor?: boolean } = {}
  ): React.JSX.Element => (
    <ContextMenu.Item
      className={MENU_ITEM}
      disabled={!onSelect}
      title={options.title}
      onSelect={() => {
        keepFocus.current = options.opensEditor === true
        onSelect?.()
      }}
    >
      {label}
    </ContextMenu.Item>
  )

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          aria-label={t('copy.menuLabel')}
          className={MENU_CONTENT}
          onCloseAutoFocus={(event) => {
            if (keepFocus.current) event.preventDefault()
            keepFocus.current = false
          }}
        >
          {item(
            documents.length > 1
              ? t('copy.documents', { count: documents.length })
              : t('copy.document'),
            target ? () => copyDocuments(documents) : null
          )}
          {item(t('copy.documentArray'), target ? () => copyDocumentArray(documents) : null)}
          {item(t('copy.value'), target ? () => copyValue(target.value) : null)}
          {item(t('copy.key'), target?.key != null ? () => copyKey(target.key ?? '') : null)}
          {item(
            t('copy.fieldPath'),
            target && target.path.length > 0 ? () => copyFieldPath(target.path) : null
          )}
          {item(t('copy.id'), target && hasId ? () => copyId(target.document) : null)}
          {edit && (
            <>
              <ContextMenu.Separator className={MENU_SEPARATOR} />
              {item(t('documents:menu.editValue'), edit.edit ?? null, { opensEditor: true })}
              {item(t('documents:menu.renameField'), edit.rename ?? null, {
                title: edit.renameBlocked,
                opensEditor: true
              })}
              {item(t('documents:menu.removeField'), edit.remove ?? null)}
              {item(t('documents:menu.addFieldAfter'), edit.addAfter ?? null)}
            </>
          )}
          {remove && (
            <>
              <ContextMenu.Separator className={MENU_SEPARATOR} />
              {item(
                t('documents:menu.deleteDocuments', { count: remove.count }),
                remove.enabled && remove.count > 0 ? remove.run : null,
                { title: remove.enabled ? undefined : t('documents:menu.deleteLocked') }
              )}
              {remove.bulk && remove.count > 0 && (
                <BulkItems
                  enabled={remove.enabled}
                  bulk={remove.bulk}
                  item={item}
                  lockedTitle={t('bulk:menu.locked')}
                  labels={{
                    update: t('bulk:menu.updateSelected', { count: remove.count }),
                    delete: t('bulk:menu.deleteSelected', { count: remove.count })
                  }}
                />
              )}
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

/** The bulk change items of the menu, for the selected documents. */
function BulkItems({
  enabled,
  bulk,
  item,
  lockedTitle,
  labels
}: {
  enabled: boolean
  bulk: (kind: BulkKind) => void
  item: (label: string, onSelect: (() => void) | null, options?: { title?: string }) => ReactNode
  lockedTitle: string
  labels: { update: string; delete: string }
}): React.JSX.Element {
  const title = enabled ? undefined : lockedTitle
  return (
    <>
      {item(labels.update, enabled ? () => bulk('update') : null, { title })}
      {item(labels.delete, enabled ? () => bulk('delete') : null, { title })}
    </>
  )
}
