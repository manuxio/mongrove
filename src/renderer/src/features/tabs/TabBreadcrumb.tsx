import { useTranslation } from 'react-i18next'
import { connectionHostSummary } from '@shared/connections/label'
import { EnvironmentBadge } from '../connections/EnvironmentBadge'
import { useSavedConnection } from '../connections/store'
import type { Tab } from './types'

const SEPARATOR = '›'

/**
 * `[PROD] Connection (host:port) › database › collection` above the tab content (§3); a
 * SmartShell tab shows `› database › SmartShell`, a GridFS tab `› database › GridFS buckets ›
 * bucket`, a Users and roles tab `› Users and roles`, server status and profiler tabs
 * `› database › Server status` / `› database › Profiler`.
 */
export function TabBreadcrumb({ tab }: { tab: Tab }): React.JSX.Element {
  const { t } = useTranslation(['tabs', 'gridfs', 'serverStatus'])
  const connection = useSavedConnection(tab.connectionId)
  const address = connection ? connectionHostSummary(connection.config) : ''

  return (
    <nav aria-label={t('breadcrumb.label')} className="shrink-0 px-4 pt-3 pb-1">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-muted">
        <li className="flex min-w-0 flex-wrap items-center gap-x-2">
          {connection && (
            <EnvironmentBadge environment={connection.config.appearance.environment} />
          )}
          <span className="break-words text-fg">{connection?.config.name}</span>
          {address && (
            <span className="font-mono text-ui-sm break-all">
              {t('breadcrumb.address', { address })}
            </span>
          )}
        </li>
        <li aria-hidden="true">{SEPARATOR}</li>
        {tab.kind === 'users' ? (
          <li aria-current="page" className="font-semibold break-all text-fg">
            {t('breadcrumb.users')}
          </li>
        ) : (
          <>
            <li className="break-all">{tab.database}</li>
            <li aria-hidden="true">{SEPARATOR}</li>
            {tab.kind === 'gridfs' && (
              <>
                <li>{t('gridfs:breadcrumb')}</li>
                <li aria-hidden="true">{SEPARATOR}</li>
              </>
            )}
            <li aria-current="page" className="font-semibold break-all text-fg">
              {tab.kind === 'shell'
                ? t('breadcrumb.shell')
                : tab.kind === 'gridfs'
                  ? tab.bucket
                  : tab.kind === 'serverStatus'
                    ? t('serverStatus:breadcrumb')
                    : tab.kind === 'profiler'
                      ? t('serverStatus:profiler.breadcrumb')
                      : tab.kind === 'databaseStats'
                        ? t('insights:menu.statistics')
                        : tab.collection}
            </li>
          </>
        )}
      </ol>
    </nav>
  )
}
