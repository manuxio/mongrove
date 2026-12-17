import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { IconButton } from '../../components/ui/IconButton'
import { BrandLogo } from '../../components/ui/BrandLogo'
import { cx } from '../../components/ui/cx'
import { MenuIcon, MoonIcon, SunIcon } from '../../components/ui/icons'
import { UserMenu } from '../../features/account/UserMenu'
import { useSettingsDialog } from '../../features/settings/dialog-store'
import { SettingsIcon } from '../../features/settings/SettingsIcon'
import { showAppMenuUnder, useTitleBarColors, useWindowChrome } from './window-chrome'

interface TopBarProps {
  isDark: boolean
  onToggleTheme: () => void
  /** Toolbar buttons (Connect, SmartShell, Aggregate, …), added by later phases. */
  toolbar?: ReactNode
}

/**
 * The app's top bar; in the desktop app it is also the window's title bar
 * (features/frameless-window.md): it drags the window, leaves room for the OS window
 * buttons and, on Windows and Linux, opens the application menu from a menu button.
 */
export function TopBar({ isDark, onToggleTheme, toolbar }: TopBarProps): React.JSX.Element {
  const { t } = useTranslation(['layout', 'settings'])
  const openSettings = useSettingsDialog((state) => state.open)
  const themeLabel = isDark ? t('topBar.switchToLight') : t('topBar.switchToDark')
  const chrome = useWindowChrome()
  const header = useRef<HTMLElement>(null)
  useTitleBarColors(header, chrome)

  return (
    <header
      ref={header}
      data-workspace-part="top-bar"
      data-title-bar={chrome === 'none' ? undefined : chrome}
      className={cx(
        'flex h-12 shrink-0 items-center gap-4 border-b border-border bg-chrome',
        chrome === 'overlay' ? 'pr-4 pl-2' : 'px-4'
      )}
    >
      {chrome === 'overlay' && (
        <IconButton
          label={t('topBar.appMenu')}
          aria-haspopup="menu"
          className="-mr-2"
          onClick={(event) => showAppMenuUnder(event.currentTarget)}
        >
          <MenuIcon className="text-base" />
        </IconButton>
      )}
      <BrandLogo variant="horizontal" className="h-8 shrink-0" />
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
