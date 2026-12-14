import { useTranslation } from 'react-i18next'
import { useOpenConnections } from '../../features/connections/store'

/** Bottom bar: global status on the left, connection summary on the right. */
export function StatusBar(): React.JSX.Element {
  const { t } = useTranslation('layout')
  const openCount = useOpenConnections().length

  return (
    <footer
      aria-label={t('statusBar.label')}
      data-workspace-part="status-bar"
      className="flex min-h-6 shrink-0 flex-wrap items-center justify-between gap-x-4 border-t border-border bg-chrome px-3 text-ui-sm text-fg-muted"
    >
      <span role="status">{t('statusBar.ready')}</span>
      <span>{t('statusBar.connections', { count: openCount })}</span>
    </footer>
  )
}
