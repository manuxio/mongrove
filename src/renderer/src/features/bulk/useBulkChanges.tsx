import { useState, type ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { BulkKind } from '@shared/types/bulk'
import type { SavedConnection } from '@shared/types/connection'
import { MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { guarded } from '../documents/guard'
import type { QueryController } from '../query/use-query-controller'
import { parseTimeoutField } from '../query/state'
import type { QueryTab } from '../tabs/types'
import { BulkChangeDialog } from './BulkChangeDialog'

export interface BulkChanges {
  /** Items for the Run button's menu (separator, Update…, Delete…). */
  menuItems: ReactNode
  /** The dialog; render it once in the tab. */
  dialog: ReactNode
}

/**
 * Update / Delete documents by query for a collection tab (features/bulk-changes.md). The
 * dialog starts from the tab's current Query; the items are disabled while the tab is
 * read-only (its own lock or read-only access). After a change the tab's results reload.
 */
export function useBulkChanges(
  tab: QueryTab,
  controller: QueryController,
  connection: SavedConnection | undefined,
  readOnly: boolean
): BulkChanges {
  const { t } = useTranslation('bulk')
  const [kind, setKind] = useState<BulkKind | null>(null)
  const [lastKind, setLastKind] = useState<BulkKind>('update')

  const open = (next: BulkKind): void => {
    // Pending inline edits would be overwritten by the reload that follows a change.
    guarded(tab.id, 'navigate', () => {
      setLastKind(next)
      setKind(next)
    })
  }

  const title = readOnly ? t('menu.locked') : undefined
  const menuItems = (
    <>
      <DropdownMenu.Separator className={MENU_SEPARATOR} />
      <DropdownMenu.Item
        disabled={readOnly}
        title={title}
        onSelect={() => open('update')}
        className={MENU_ITEM}
      >
        {t('menu.update')}
      </DropdownMenu.Item>
      <DropdownMenu.Item
        disabled={readOnly}
        title={title}
        onSelect={() => open('delete')}
        className={MENU_ITEM}
      >
        {t('menu.delete')}
      </DropdownMenu.Item>
    </>
  )

  const timeout = parseTimeoutField(controller.state.timeoutMs)
  const dialog = (
    <BulkChangeDialog
      open={kind !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) setKind(null)
      }}
      kind={kind ?? lastKind}
      target={controller.target}
      initialFilter={controller.state.fields.filter}
      readOnly={readOnly}
      typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
      {...(typeof timeout === 'number' ? { maxTimeMS: timeout } : {})}
      onChanged={controller.reload}
    />
  )

  return { menuItems, dialog }
}
