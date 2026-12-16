import { useTranslation } from 'react-i18next'
import { ErrorBoundary } from '../../components/ui/ErrorBoundary'
import { IconButton } from '../../components/ui/IconButton'
import { ExplorerSearch } from '../../features/explorer/ExplorerSearch'
import { ExplorerTree } from '../../features/explorer/ExplorerTree'
import { useExplorerStore } from '../../features/explorer/store'
import { HistoryToggleButton } from '../../features/history/HistoryToggleButton'

interface SidebarProps {
  width: number
}

/** Left panel: "Open connections" header, search field and the tree. */
export function Sidebar({ width }: SidebarProps): React.JSX.Element {
  const { t } = useTranslation('layout')
  const cycleTextSize = useExplorerStore((s) => s.cycleTextSize)

  return (
    <aside
      aria-labelledby="sidebar-title"
      style={{ width }}
      data-workspace-part="sidebar"
      className="flex shrink-0 flex-col bg-chrome"
    >
      <div className="flex min-h-10 items-center justify-between gap-2 px-4 pt-3">
        <h2
          id="sidebar-title"
          className="min-w-0 text-ui-sm font-semibold tracking-wider break-words text-fg-muted uppercase"
        >
          {t('sidebar.title')}
        </h2>
        <HistoryToggleButton className="-mr-1 ml-auto" />
        <IconButton
          size="sm"
          label={t('sidebar.textSize')}
          onClick={cycleTextSize}
          className="w-auto px-1.5 font-semibold"
        >
          {t('sidebar.textSizeButton')}
        </IconButton>
      </div>
      <div className="px-3 py-2">
        <ExplorerSearch />
      </div>
      <div className="min-h-0 flex-1">
        <ErrorBoundary>
          <ExplorerTree />
        </ErrorBoundary>
      </div>
    </aside>
  )
}
