import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { useHistoryStore } from '../history/history-store'
import { HistoryIcon } from '../history/icons'

/**
 * History (features/smartshell.md, "History"): the docked history panel, following the tab,
 * on the tab's connection and filtered on shell runs.
 */
export function ShellHistoryButton(): React.JSX.Element {
  const { t } = useTranslation('shell')
  const { t: th } = useTranslation('history')
  // Pressed while the panel follows the tabs (not pinned to a tree node).
  const historyOpen = useHistoryStore((s) => s.panelOpen && s.pinned === null)
  return (
    <Button
      variant="ghost"
      aria-pressed={historyOpen}
      onClick={() => {
        const store = useHistoryStore.getState()
        if (historyOpen) {
          store.closePanel()
          return
        }
        store.openPanel({ scope: 'connection' })
        store.setFilters({ type: 'shell' })
      }}
      title={t('toolbar.historyTooltip')}
    >
      <HistoryIcon className="size-3.5" />
      {th('toolbar.history')}
    </Button>
  )
}
