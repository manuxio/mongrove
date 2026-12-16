import { useTranslation } from 'react-i18next'
import type { ThemeState } from '../theme'
import { ConnectButton } from './ConnectButton'
import { Splitter } from '../../components/ui/Splitter'
import { HistoryDock } from '../../features/history/HistoryDock'
import { ImportExportHost } from '../../features/import-export/ImportExportHost'
import { ShellButton } from '../../features/shell/ShellButton'
import { MainArea } from './MainArea'
import { Sidebar } from './Sidebar'
import { StatusBar } from './StatusBar'
import { TopBar } from './TopBar'
import { SIDEBAR_MAX, SIDEBAR_MIN, useSidebarWidth } from './useSidebarWidth'

interface AppShellProps {
  theme: ThemeState
}

/**
 * Window layout: top bar, environment warning bar (full width, mockup 15), resizable
 * sidebar + tab area, status bar.
 */
export function AppShell({ theme }: AppShellProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const [sidebarWidth, setSidebarWidth] = useSidebarWidth()

  return (
    <div data-workspace-part="shell" className="flex h-full flex-col bg-surface text-fg">
      <TopBar
        isDark={theme.isDark}
        onToggleTheme={() => theme.setTheme(theme.isDark ? 'light' : 'dark')}
        toolbar={
          <>
            <ConnectButton />
            <ShellButton />
          </>
        }
      />
      {/* relative: below 1200 px the history panel floats over the main area. */}
      <div className="relative flex min-h-0 flex-1">
        <Sidebar width={sidebarWidth} />
        <Splitter
          value={sidebarWidth}
          min={SIDEBAR_MIN}
          max={SIDEBAR_MAX}
          onChange={setSidebarWidth}
          label={t('sidebar.resize')}
        />
        <MainArea />
        <HistoryDock />
      </div>
      <StatusBar />
      <ImportExportHost />
    </div>
  )
}
