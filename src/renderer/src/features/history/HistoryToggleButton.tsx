import { useTranslation } from 'react-i18next'
import { IconButton } from '@renderer/components/ui/IconButton'
import { useHistoryStore } from './history-store'
import { HistoryIcon } from './icons'

/** Side bar icon that shows / hides the docked query history (Ctrl+H). */
export function HistoryToggleButton({ className }: { className?: string }): React.JSX.Element {
  const { t } = useTranslation('history')
  const open = useHistoryStore((s) => s.panelOpen)
  return (
    <IconButton
      size="sm"
      label={t('toolbar.historyTooltip')}
      aria-pressed={open}
      onClick={() => useHistoryStore.getState().togglePanel()}
      className={className}
    >
      <HistoryIcon />
    </IconButton>
  )
}
