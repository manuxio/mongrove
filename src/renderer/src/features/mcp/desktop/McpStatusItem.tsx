import { useEffect } from 'react'
import { DropdownMenu } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { MENU_CONTENT, MENU_ITEM } from '@renderer/components/ui/menu'
import { useIsServerMode } from '@renderer/platform/mode'
import { useHistoryStore } from '../../history/history-store'
import { useSettingsDialog } from '../../settings/dialog-store'
import { useMcpDesktopStore } from './desktop-store'

/**
 * Bottom bar: "MCP · 2 clients" while the desktop MCP server is on, with a menu to pause all
 * calls, open the MCP activity (query history filtered by type MCP) and open the settings.
 */
export function McpStatusItem(): React.JSX.Element | null {
  const { t } = useTranslation('mcp')
  const serverMode = useIsServerMode()
  const status = useMcpDesktopStore((state) => state.status)
  const update = useMcpDesktopStore((state) => state.update)

  useEffect(() => {
    if (!serverMode) useMcpDesktopStore.getState().init()
  }, [serverMode])

  if (serverMode || !status?.enabled) return null
  const label =
    status.state === 'error'
      ? t('desktop.statusBar.error')
      : status.paused
        ? t('desktop.statusBar.paused')
        : t('desktop.statusBar.clients', { count: status.connected.length })

  const openActivity = (): void => {
    const history = useHistoryStore.getState()
    history.setFilters({ type: 'mcp' })
    history.openPanel({ scope: 'all' })
  }

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className={`rounded-control px-1.5 hover:bg-hover hover:text-fg ${
          status.paused || status.state === 'error' ? 'text-warning' : ''
        }`}
        aria-label={t('desktop.statusBar.menuLabel', { status: label })}
      >
        {label}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="top" align="end" sideOffset={4} className={MENU_CONTENT}>
          <DropdownMenu.Item
            className={MENU_ITEM}
            onSelect={() => void update({ paused: !status.paused }).catch(() => undefined)}
          >
            {status.paused ? t('desktop.resume') : t('desktop.pause')}
          </DropdownMenu.Item>
          <DropdownMenu.Item className={MENU_ITEM} onSelect={openActivity}>
            {t('desktop.statusBar.activity')}
          </DropdownMenu.Item>
          <DropdownMenu.Item
            className={MENU_ITEM}
            onSelect={() => useSettingsDialog.getState().open('mcp')}
          >
            {t('desktop.statusBar.settings')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
