import type { ReactNode } from 'react'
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
  remove?: () => void
  addAfter?: () => void
}

interface CopyContextMenuProps {
  /** The last right-clicked item; set by the rows in their `onContextMenu`. */
  target: CopyTarget | null
  /** Documents a document copy refers to (the selection); default: the target's document. */
  documentsFor?: (target: CopyTarget) => unknown[]
  edit?: EditTargetActions | null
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
  children
}: CopyContextMenuProps): React.JSX.Element {
  const { t } = useTranslation(['results', 'documents'])
  const documents = target ? (documentsFor?.(target) ?? [target.document]) : []
  const targetDocument = target?.document
  const hasId = isPlainObject(targetDocument) && '_id' in targetDocument
  const item = (label: string, onSelect: (() => void) | null): React.JSX.Element => (
    <ContextMenu.Item className={MENU_ITEM} disabled={!onSelect} onSelect={() => onSelect?.()}>
      {label}
    </ContextMenu.Item>
  )

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content aria-label={t('copy.menuLabel')} className={MENU_CONTENT}>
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
              {item(t('documents:menu.editValue'), edit.edit ?? null)}
              {item(t('documents:menu.removeField'), edit.remove ?? null)}
              {item(t('documents:menu.addFieldAfter'), edit.addAfter ?? null)}
            </>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
