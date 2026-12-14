import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { ChevronDownIcon } from '../../app/icons'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useConnectionsStore } from '../connections/store'
import { useTabsStore } from './store'
import { moveTabToNewWindow } from './transfer'

/** Drop-down list of every open tab, on the right of the strip (§3). */
export function TabListMenu(): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabId = useTabsStore((s) => s.activeTabId)
  const activateTab = useTabsStore((s) => s.activateTab)
  const saved = useConnectionsStore((s) => s.saved)
  const label = t('allTabsCount', { count: tabs.length })

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={label}
        title={label}
        className="mx-1 mb-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-hover hover:text-fg data-[state=open]:bg-hover"
      >
        <ChevronDownIcon />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 max-h-[min(60vh,var(--radix-dropdown-menu-content-available-height))] max-w-[min(32rem,90vw)] min-w-56 overflow-y-auto rounded-md border border-border bg-panel p-1 text-fg shadow-lg"
        >
          <DropdownMenu.Label className="px-2 py-1 text-ui-sm font-semibold text-fg-muted">
            {t('allTabs')}
          </DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={activeTabId ?? ''} onValueChange={activateTab}>
            {tabs.map((tab) => {
              const connection = saved.find((c) => c.config.id === tab.connectionId)
              return (
                <DropdownMenu.RadioItem
                  key={tab.id}
                  value={tab.id}
                  className="flex cursor-default items-start gap-2 rounded px-2 py-1.5 outline-none data-[highlighted]:bg-hover data-[state=checked]:font-semibold"
                >
                  <span
                    aria-hidden="true"
                    className="mt-1.5 size-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: connection?.config.appearance.color ?? 'transparent'
                    }}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-1.5 break-words">
                      {connection && (
                        <EnvironmentBadge environment={connection.config.appearance.environment} />
                      )}
                      {tab.collection}
                    </span>
                    <span className="text-ui-sm font-normal break-words text-fg-muted">
                      {t('tooltip', {
                        connection: connection?.config.name ?? '',
                        database: tab.database,
                        collection: tab.collection
                      })}
                    </span>
                  </span>
                </DropdownMenu.RadioItem>
              )
            })}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item
            disabled={!activeTabId || tabs.length < 2}
            onSelect={() => {
              if (activeTabId) void moveTabToNewWindow(activeTabId)
            }}
            className="flex cursor-default items-center rounded px-2 py-1.5 outline-none data-[disabled]:opacity-50 data-[highlighted]:bg-hover"
          >
            {t('moveActiveToNewWindow')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
