import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/ui/EmptyState'
import { TabsIcon } from '../../components/ui/icons'
import { ConnectionStartQueries } from '../history/ConnectionStartQueries'
import { useTabDrop } from './useTabDrop'

/** Shown when no tab is open; a tab dragged from another window can be dropped here. */
export function TabsEmptyState(): React.JSX.Element {
  const { t } = useTranslation('tabs')
  const drop = useTabDrop(null)
  return (
    <div
      onDragOver={drop.onDragOver}
      onDragLeave={drop.onDragLeave}
      onDrop={drop.onDrop}
      className={`flex h-full flex-col overflow-auto ${drop.indicatorX !== null ? 'bg-hover' : ''}`}
    >
      <div className="min-h-48 flex-1">
        <EmptyState icon={<TabsIcon />} title={t('emptyTitle')} message={t('emptyMessage')} />
      </div>
      {/* Start page of the connection opened last (features/query-history.md). */}
      <ConnectionStartQueries />
    </div>
  )
}
