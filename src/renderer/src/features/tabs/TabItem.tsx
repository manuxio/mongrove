import { memo, type CSSProperties, type MouseEvent } from 'react'
import type { TabStyle } from '@shared/types/settings'
import { ContextMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { CloseIcon } from '../../app/icons'
import { IconButton } from '../../components/ui/IconButton'
import { MENU_CONTENT, MENU_ITEM } from '../../components/ui/menu'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useSavedConnection } from '../connections/store'
import { tabElementId, tabPanelId } from './ids'
import { useIsServerMode } from '@renderer/platform/mode'
import { useSettingsStore } from '../settings/settings-store'
import { useTabsStore } from './store'
import { beginTabDrag, endTabDrag, moveTabToNewWindow } from './transfer'
import type { Tab } from './types'
import { requestCloseTab } from './close-guard'

const BASE = 'flex max-w-64 shrink-0 cursor-default items-center gap-1.5 pr-1 pl-3 select-none'
const INACTIVE = 'text-fg-muted hover:bg-hover hover:text-fg'

/**
 * Classes and inline style of a tab for the chosen tab style (Settings › Appearance,
 * features/tab-styles.md). `color` is the connection colour, if any.
 */
export function tabLook(
  style: TabStyle,
  active: boolean,
  color: string | undefined
): { className: string; style: CSSProperties } {
  const bar = color ?? 'transparent'
  switch (style) {
    case 'classic':
      return {
        className: `${BASE} h-9 rounded-t-md border-x border-t-2 ${
          active
            ? '-mb-px border-x-border bg-surface font-medium text-fg'
            : `border-x-transparent ${INACTIVE}`
        }`,
        style: { borderTopColor: bar }
      }
    case 'raised':
      return {
        className: `${BASE} h-9 rounded-t-md border-x border-t-[3px] ${
          active
            ? '-mb-px border-x-border bg-surface font-semibold text-fg shadow-[0_-2px_6px_rgb(0_0_0/0.08)]'
            : `border-x-transparent border-t-transparent ${INACTIVE}`
        }`,
        style: active ? { borderTopColor: bar } : {}
      }
    case 'underline':
      return {
        className: `${BASE} h-9 border-b-[3px] ${
          active
            ? 'border-b-accent bg-surface font-semibold text-fg'
            : `border-b-transparent ${INACTIVE}`
        }`,
        style: {}
      }
    case 'tint':
      return {
        className: `${BASE} h-9 rounded-t-md border-t-[3px] ${
          active ? 'font-semibold text-fg' : `border-t-transparent ${INACTIVE}`
        }`,
        style: active
          ? {
              borderTopColor: color ?? 'var(--color-accent)',
              background: `color-mix(in srgb, ${color ?? 'var(--color-accent)'} 16%, var(--color-surface))`
            }
          : {}
      }
    case 'inverted':
      return {
        className: `${BASE} mb-1 h-[30px] rounded-md ${
          active ? 'bg-fg font-semibold text-surface' : INACTIVE
        }`,
        style: {}
      }
  }
}

interface TabItemProps {
  tab: Tab
  active: boolean
}

/**
 * One tab: env label, collection name, close button; the selected tab's look follows the
 * tab style setting (connection colour bar, card, underline, tint or inverted).
 * Draggable (reorder, move to another window or out to a new one); right-click or
 * Shift+F10 opens its menu (move to a new window, close).
 */
export const TabItem = memo(function TabItem({ tab, active }: TabItemProps): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const connection = useSavedConnection(tab.connectionId)
  const appearance = connection?.config.appearance
  const tabStyle = useSettingsStore((s) => s.settings?.tabStyle ?? 'raised')
  const look = tabLook(tabStyle, active, appearance?.color ?? undefined)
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
          style={look.style}
          className={look.className}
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
