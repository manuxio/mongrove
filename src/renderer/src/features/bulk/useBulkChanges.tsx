import { useEffect, useState, type ReactNode } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import type { BulkKind } from '@shared/types/bulk'
import type { SavedConnection } from '@shared/types/connection'
import { MENU_ITEM, MENU_SEPARATOR } from '@renderer/components/ui/menu'
import { guarded } from '../documents/guard'
import type { QueryController } from '../query/use-query-controller'
import { parseTimeoutField } from '../query/state'
import type { QueryTab } from '../tabs/types'
import { BulkEditorDialog } from './BulkEditorDialog'
import { takeBulkRequest, useBulkRequests, type BulkScope } from './bulk-store'

export interface BulkChanges {
  /** Items for the Run button's menu (separator, Update…, Delete…). */
  menuItems: ReactNode
  /** The editor; render it once in the tab. */
  dialog: ReactNode
}

interface Opened {
  kind: BulkKind
  selection: readonly unknown[]
  scope: BulkScope
}

const NO_SELECTION: readonly unknown[] = []

/**
 * Update / Delete documents by query for a collection tab (features/bulk-changes.md). The
 * editor starts from the tab's current Query (and selection, when it was opened on it); it
 * opens from the Run menu here and from requests of the result toolbar, the results' context
 * menu, the side tree and the palette (`bulk-store`). After a change the tab's results reload.
 */
export function useBulkChanges(
  tab: QueryTab,
  controller: QueryController,
  connection: SavedConnection | undefined,
  readOnly: boolean
): BulkChanges {
  const { t } = useTranslation('bulk')
  const [opened, setOpened] = useState<Opened | null>(null)
  const [last, setLast] = useState<Opened>({
    kind: 'update',
    selection: NO_SELECTION,
    scope: 'filter'
  })

  const open = (next: Opened): void => {
    // Pending inline edits would be overwritten by the reload that follows a change.
    guarded(tab.id, 'navigate', () => {
      setLast(next)
      setOpened(next)
    })
  }

  // Requests from elsewhere (toolbar, context menus, tree, palette) naming this tab.
  const pending = useBulkRequests((state) => state.request)
  const tabId = tab.id
  useEffect(() => {
    if (pending?.tabId !== tabId) return
    const request = takeBulkRequest(tabId)
    if (!request) return
    const next = { kind: request.kind, selection: request.selection, scope: request.scope }
    guarded(tabId, 'navigate', () => {
      setLast(next)
      setOpened(next)
    })
  }, [pending, tabId])

  const title = readOnly ? t('menu.locked') : undefined
  const item = (kind: BulkKind, label: string): ReactNode => (
    <DropdownMenu.Item
      disabled={readOnly}
      title={title}
      onSelect={() => open({ kind, selection: NO_SELECTION, scope: 'filter' })}
      className={MENU_ITEM}
    >
      {label}
    </DropdownMenu.Item>
  )
  const menuItems = (
    <>
      <DropdownMenu.Separator className={MENU_SEPARATOR} />
      {item('update', t('menu.update'))}
      {item('delete', t('menu.delete'))}
    </>
  )

  const shown = opened ?? last
  const timeout = parseTimeoutField(controller.state.timeoutMs)
  const dialog = (
    <BulkEditorDialog
      open={opened !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) setOpened(null)
      }}
      kind={shown.kind}
      target={controller.target}
      initialFilter={controller.state.fields.filter}
      selection={shown.selection}
      scope={shown.scope}
      readOnly={readOnly}
      typedConfirmation={connection?.config.appearance.typedConfirmation ?? false}
      {...(typeof timeout === 'number' ? { maxTimeMS: timeout } : {})}
      onChanged={controller.reload}
    />
  )

  return { menuItems, dialog }
}
