import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/ui/EmptyState'
import { DatabaseIcon } from '../../components/ui/icons'

/** Tree of open connections. Placeholder until the connection phase. */
export function ExplorerTree(): React.JSX.Element {
  const { t } = useTranslation('layout')

  return (
    <div role="group" aria-label={t('sidebar.treeLabel')} className="h-full">
      <EmptyState
        icon={<DatabaseIcon />}
        title={t('sidebar.emptyTitle')}
        message={t('sidebar.emptyMessage')}
      />
    </div>
  )
}
