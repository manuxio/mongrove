import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { CollectionStats } from '@shared/types/stats'
import { Button } from '@renderer/components/ui/Button'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { DatabaseIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { useTabsStore } from '../../tabs/store'
import type { CollectionStatsTab } from '../../tabs/types'
import {
  CappedSection,
  StorageCards,
  TimeSeriesSection,
  ValidationSection,
  ViewSection
} from './CollectionDetails'
import { IndexSizesTable } from './IndexSizesTable'
import { SectionError } from './SectionError'
import { StatSection } from './StatCard'
import { StatsErrorState } from './StatsErrorState'
import { useStats } from './stats-store'
import { StatsToolbar } from './StatsToolbar'

function CollectionBody({ stats }: { stats: CollectionStats }): React.JSX.Element {
  const { t } = useTranslation('insights')
  if (!stats.exists) {
    return (
      <EmptyState
        icon={<DatabaseIcon />}
        title={t('collection.missing.title')}
        message={t('collection.missing.message')}
      />
    )
  }
  if (stats.type === 'view') return <ViewSection options={stats.options} />
  return (
    <>
      {stats.storage ? (
        <StorageCards storage={stats.storage} />
      ) : (
        stats.storageError && (
          <SectionError error={stats.storageError} what={t('collection.storageUnavailable')} />
        )
      )}
      <CappedSection options={stats.options} storage={stats.storage} />
      <TimeSeriesSection options={stats.options} />
      <StatSection title={t('collection.indexes.title')}>
        {stats.indexes ? (
          <IndexSizesTable indexes={stats.indexes} total={stats.storage?.totalIndexSize ?? 0} />
        ) : (
          stats.indexesError && (
            <SectionError error={stats.indexesError} what={t('collection.indexes.unavailable')} />
          )
        )}
      </StatSection>
      {stats.options ? (
        <ValidationSection options={stats.options} />
      ) : (
        stats.optionsError && (
          <StatSection title={t('collection.validation.title')}>
            <SectionError
              error={stats.optionsError}
              what={t('collection.validation.unavailable')}
            />
          </StatSection>
        )
      )}
    </>
  )
}

/**
 * Statistics of a collection (features/database-statistics.md): storage, compression, capped
 * limits, index sizes and validation rules; a view shows its pipeline. Read when the tab is
 * first shown and on Refresh only.
 */
export function CollectionStatsView({ tab }: { tab: CollectionStatsTab }): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { connectionId, database, collection } = tab
  const read = useCallback(
    () => window.api.stats.collection({ connectionId, database, collection }),
    [connectionId, database, collection]
  )
  const { load, refresh } = useStats(tab.id, read)
  const data = load.state === 'ready' ? load.data : load.previous
  const ref = { connectionId, database, collection }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F5' || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    refresh()
  }

  return (
    <div
      role="region"
      aria-label={t('collection.tabLabel', { collection })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-2 px-4 pt-2 pb-4"
    >
      <StatsToolbar
        label={t('collection.toolbarLabel')}
        loading={load.state === 'loading'}
        fetchedAt={data?.fetchedAt ?? null}
        onRefresh={refresh}
      >
        {data?.exists !== false && data?.type !== 'view' && (
          <Button variant="ghost" onClick={() => useTabsStore.getState().openIndexesTab(ref)}>
            {t('collection.openIndexes')}
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() => useTabsStore.getState().openSchemaTab(ref)}
          title={t('schema.openTooltip')}
        >
          {t('collection.openSchema')}
        </Button>
      </StatsToolbar>
      {load.state === 'error' && data === null ? (
        <StatsErrorState
          connectionId={connectionId}
          error={load.error}
          title={t('common.errorTitle')}
          onRetry={refresh}
        />
      ) : data === null ? (
        <EmptyState icon={<SpinnerIcon />} tone="accent" title={t('common.loading')} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto pr-1">
          {load.state === 'error' && (
            <SectionError error={load.error} what={t('common.errorTitle')} />
          )}
          <CollectionBody stats={data} />
        </div>
      )}
    </div>
  )
}
