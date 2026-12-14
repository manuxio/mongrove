import { useTranslation } from 'react-i18next'
import type { ThemeState } from '../theme'
import { MainArea } from './MainArea'
import { Sidebar } from './Sidebar'
import { Splitter } from './Splitter'
import { StatusBar } from './StatusBar'
import { TopBar } from './TopBar'
import { SIDEBAR_MAX, SIDEBAR_MIN, useSidebarWidth } from './useSidebarWidth'

interface AppShellProps {
  theme: ThemeState
}

/** Window layout: top bar, resizable sidebar + tab area, status bar. */
export function AppShell({ theme }: AppShellProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth()

  return (
    <div className="flex h-full flex-col bg-surface text-fg">
      <TopBar
        isDark={theme.isDark}
        onToggleTheme={() => theme.setTheme(theme.isDark ? 'light' : 'dark')}
      />
      <div className="flex min-h-0 flex-1">
        <Sidebar width={sidebarWidth} />
        <Splitter
          value={sidebarWidth}
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          onChange={setSidebarWidth}
          label={t('sidebar.resize')}
        />
        <MainArea />
      </div>
      <StatusBar />
    </div>
  )
}
