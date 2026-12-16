import { useTranslation } from 'react-i18next'
import { SpinnerIcon } from '../../components/ui/icons'
import { useOpenConnections } from '../../features/connections/store'
import { JobsIndicator } from '../../features/import-export/JobsIndicator'
import { McpStatusItem } from '../../features/mcp/desktop/McpStatusItem'
import { UpdateNotice } from '../../features/updates/UpdateNotice'
import { useServerConnection } from '../../platform/server-connection'
import { useCollectionCount } from './use-collection-count'

/** Bottom bar: global status on the left, connection summary on the right. */
export function StatusBar(): React.JSX.Element {
  const { t } = useTranslation(['layout', 'common'])
  const openCount = useOpenConnections().length
  // Server mode: the WebSocket to the server (always `connected` in the desktop app).
  const socket = useServerConnection((state) => state.socket)
  const down = socket === 'reconnecting' || socket === 'offline'
  const collection = useCollectionCount()

  return (
    <footer
      aria-label={t('statusBar.label')}
      data-workspace-part="status-bar"
      className="flex min-h-6 shrink-0 flex-wrap items-center justify-between gap-x-4 border-t border-border bg-chrome px-3 text-ui-sm text-fg-muted"
    >
      <span className="flex items-center gap-3">
        <span role="status" className={down ? 'flex items-center gap-1.5 text-warning' : undefined}>
          {down && <SpinnerIcon className="size-3" />}
          {socket === 'reconnecting'
            ? t('common:server.reconnecting')
            : socket === 'offline'
              ? t('common:server.offline')
              : t('statusBar.ready')}
        </span>
        <JobsIndicator />
        <UpdateNotice />
      </span>
      <span className="flex items-center gap-4">
        {collection && collection.count !== null && (
          <span title={t('statusBar.estimatedTooltip')}>
            {t('statusBar.collectionCount', {
              collection: collection.collection,
              count: collection.count
            })}
          </span>
        )}
        <McpStatusItem />
        <span>{t('statusBar.connections', { count: openCount })}</span>
      </span>
    </footer>
  )
}
