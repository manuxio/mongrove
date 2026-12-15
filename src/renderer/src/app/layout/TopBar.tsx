import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../../components/ui/IconButton'
import { LogoIcon, MoonIcon, SunIcon } from '../../components/ui/icons'
import { UserMenu } from '../../features/account/UserMenu'
import { useSettingsDialog } from '../../features/settings/dialog-store'
import { SettingsIcon } from '../../features/settings/SettingsIcon'

interface TopBarProps {
  isDark: boolean
  onToggleTheme: () => void
  /** Toolbar buttons (Connect, SmartShell, Aggregate, …), added by later phases. */
  toolbar?: ReactNode
}

export function TopBar({ isDark, onToggleTheme, toolbar }: TopBarProps): React.JSX.Element {
  const { t } = useTranslation(['layout', 'settings'])
  const openSettings = useSettingsDialog((state) => state.open)
  const themeLabel = isDark ? t('topBar.switchToLight') : t('topBar.switchToDark')

  return (
    <header
      data-workspace-part="top-bar"
      className="flex h-12 shrink-0 items-center gap-4 border-b border-border bg-chrome px-4"
    >
      <div className="flex shrink-0 items-center gap-2">
        <LogoIcon className="text-xl text-accent" />
        <span className="text-ui-lg font-bold">{t('appName')}</span>
      </div>
      <div
        role="toolbar"
        aria-label={t('topBar.toolbarLabel')}
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
      >
        {toolbar}
      </div>
      <IconButton label={themeLabel} onClick={onToggleTheme}>
        {isDark ? <SunIcon className="text-base" /> : <MoonIcon className="text-base" />}
      </IconButton>
      <IconButton label={t('settings:open')} onClick={() => openSettings()}>
        <SettingsIcon className="text-base" />
      </IconButton>
      <UserMenu />
    </header>
  )
}
