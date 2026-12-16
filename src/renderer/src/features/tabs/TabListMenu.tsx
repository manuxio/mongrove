import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon } from '../../app/icons'
import { ColorSwatch } from '../../components/ui/Badge'
import { IconButton } from '../../components/ui/IconButton'
import { MENU_CONTENT, MENU_ITEM, MENU_LABEL, MENU_SEPARATOR } from '../../components/ui/menu'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useConnectionsStore } from '../connections/store'
import { useIsServerMode } from '@renderer/platform/mode'
import { useTabsStore } from './store'
import { moveTabToNewWindow } from './transfer'
import type { Tab } from './types'
import { useTabTitle } from './useTabTitle'
import type { SavedConnection } from '@shared/types/connection'

/** Drop-down list of every open tab, on the right of the strip (§3). */
export function TabListMenu(): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const activateTab = useTabsStore((s) => s.activateTab)
  const saved = useConnectionsStore((s) => s.saved)
  // Browser tabs cannot exchange tabs (server mode).
  const canMoveOut = !useIsServerMode()
  const label = t('allTabsCount', { count: tabs.length })

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <IconButton label={label} className="mx-1 mb-1">
          <ChevronDownIcon />
        </IconButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className={`${MENU_CONTENT} max-h-[min(60vh,var(--radix-dropdown-menu-content-available-height))] max-w-[min(32rem,90vw)] min-w-56`}
        >
          <DropdownMenu.Label className={MENU_LABEL}>{t('allTabs')}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={activeTabId ?? ''} onValueChange={activateTab}>
            {tabs.map((tab) => {
              const connection = saved.find((c) => c.config.id === tab.connectionId)
              return (
                <DropdownMenu.RadioItem
                  key={tab.id}
                  value={tab.id}
                  className={`${MENU_ITEM} data-[state=checked]:bg-accent-subtle`}
                >
                  <span className="mt-1.5 flex self-start">
                    <ColorSwatch color={connection?.config.appearance.color} />
                  </span>
                  <TabListEntry tab={tab} connection={connection} />
                </DropdownMenu.RadioItem>
              )
            })}
          </DropdownMenu.RadioGroup>
          {canMoveOut && (
            <>
              <DropdownMenu.Separator className={MENU_SEPARATOR} />
              <DropdownMenu.Item
                disabled={!activeTabId || tabs.length < 2}
                onSelect={() => {
                  if (activeTabId) void moveTabToNewWindow(activeTabId)
                }}
                className={MENU_ITEM}
              >
                {t('moveActiveToNewWindow')}
              </DropdownMenu.Item>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/** Title and `connection › database › collection` of one tab in the list. */
function TabListEntry({
  tab,
  connection
}: {
  tab: Tab
  connection: SavedConnection | undefined
}): React.JSX.Element {
  const { title, tooltip } = useTabTitle(tab)
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-1.5 break-words">
        {connection && <EnvironmentBadge environment={connection.config.appearance.environment} />}
        {title}
      </span>
      <span className="text-ui-sm font-normal break-words text-fg-muted">{tooltip}</span>
    </span>
  )
}
