import { memo, type MouseEvent } from 'react'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { CloseIcon } from '../../app/icons'
import { IconButton } from '../../components/ui/IconButton'
import { MENU_CONTENT, MENU_ITEM } from '../../components/ui/menu'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useSavedConnection } from '../connections/store'
import { tabElementId, tabPanelId } from './ids'
import { useIsServerMode } from '@renderer/platform/mode'
import { useTabsStore } from './store'
import { beginTabDrag, endTabDrag, moveTabToNewWindow } from './transfer'
import type { Tab } from './types'
import { requestCloseTab } from './close-guard'

interface TabItemProps {
  tab: Tab
  active: boolean
}

/**
 * One tab: env label, collection name, close button; top border in the connection colour.
 * Draggable (reorder, move to another window or out to a new one); right-click or
 * Shift+F10 opens its menu (move to a new window, close).
 */
export const TabItem = memo(function TabItem({ tab, active }: TabItemProps): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const connection = useSavedConnection(tab.connectionId)
  const appearance = connection?.config.appearance
  const tooltip = t('tooltip', {
    connection: connection?.config.name ?? '',
    database: tab.database,
    collection: tab.collection
  })

  const close = (): void => requestCloseTab(tab.id)
  const canMove = useTabsStore((s) => s.tabs.length > 1)
  // Browser tabs cannot exchange tabs (server mode): no "Move to a new window".
  const canMoveOut = !useIsServerMode()

  const onMouseDown = (e: MouseEvent): void => {
    // Middle button: no auto-scroll, the tab closes on aux-click.
    if (e.button === 1) e.preventDefault()
  }

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          id={tabElementId(tab.id)}
          draggable
          onDragStart={(e) => {
            if (!beginTabDrag(tab.id, e.dataTransfer)) e.preventDefault()
          }}
          onDragEnd={(e) => endTabDrag(tab.id, e)}
          role="tab"
          aria-selected={active}
          aria-controls={active ? tabPanelId(tab.id) : undefined}
          tabIndex={active ? 0 : -1}
          title={tooltip}
          data-tab-id={tab.id}
          onMouseDown={onMouseDown}
          onAuxClick={(e) => {
            if (e.button === 1) close()
          }}
          style={{ borderTopColor: appearance?.color ?? 'transparent' }}
          className={`flex h-9 max-w-64 shrink-0 cursor-default items-center gap-1.5 rounded-t-md border-x border-t-2 pr-1 pl-3 select-none ${
            active
              ? '-mb-px border-x-border bg-surface font-medium text-fg'
              : 'border-x-transparent text-fg-muted hover:bg-hover hover:text-fg'
          }`}
        >
          {appearance && <EnvironmentBadge environment={appearance.environment} />}
          <span className="truncate">
            {tab.kind === 'indexes'
              ? t('indexes:tabTitle', { collection: tab.collection })
              : tab.kind === 'aggregation'
                ? t('aggregation:tabTitle', { collection: tab.collection })
                : tab.collection}
          </span>
          <IconButton
            size="xs"
            tabIndex={-1}
            data-tab-close
            label={t('close', { title: tab.collection })}
            title={t('closeShortcut')}
            onClick={close}
          >
            <CloseIcon />
          </IconButton>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          aria-label={t('menu.label', { title: tab.collection })}
          className={MENU_CONTENT}
        >
          {canMoveOut && (
            <ContextMenu.Item
              className={MENU_ITEM}
              disabled={!canMove}
              onSelect={() => void moveTabToNewWindow(tab.id)}
            >
              {t('menu.moveToNewWindow')}
            </ContextMenu.Item>
          )}
          <ContextMenu.Item className={MENU_ITEM} onSelect={close}>
            {t('menu.close')}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
})
