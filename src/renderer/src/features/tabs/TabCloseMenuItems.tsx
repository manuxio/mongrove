import { Fragment } from 'react'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_ITEM, MENU_SEPARATOR } from '../../components/ui/menu'
import { requestCloseTab, requestCloseTabs } from './close-guard'
import { useTabsStore } from './store'
import { tabsToClose, type CloseAction } from './tabs-logic'

/** Menu groups, separated in the menu: by position, by location, everything. */
const GROUPS: readonly (readonly CloseAction[])[] = [
  ['others', 'right', 'left'],
  ['otherCollections', 'otherDatabases', 'otherConnections'],
  ['all']
]

/**
 * The close items of a tab's context menu (features/tab-close-actions.md): this tab, then
 * the bulk actions. An action that would close nothing is disabled. Mounted only while the
 * menu is open, so the tab strip does not re-render on every tab change.
 */
export function TabCloseMenuItems({ tabId }: { tabId: string }): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const tabs = useTabsStore((s) => s.tabs)
  return (
    <>
      <ContextMenu.Item className={MENU_ITEM} onSelect={() => requestCloseTab(tabId)}>
        {t('menu.close')}
      </ContextMenu.Item>
      {GROUPS.map((group, i) => (
        <Fragment key={group[0]}>
          {i > 0 && <ContextMenu.Separator className={MENU_SEPARATOR} />}
          {group.map((action) => (
            <ContextMenu.Item
              key={action}
              className={MENU_ITEM}
              disabled={tabsToClose(tabs, tabId, action).length === 0}
              onSelect={() => void requestCloseTabs(tabId, action)}
            >
              {t(`menu.closeAction.${action}`)}
            </ContextMenu.Item>
          ))}
        </Fragment>
      ))}
    </>
  )
}
