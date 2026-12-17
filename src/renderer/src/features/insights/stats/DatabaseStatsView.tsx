import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DatabaseStats, DatabaseSummary } from '@shared/types/stats'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { DatabaseIcon, SpinnerIcon } from '@renderer/components/ui/icons'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { useFormat } from '@renderer/lib/i18n'
import { useChartTheme } from '../../charts/theme'
import { useTabsStore } from '../../tabs/store'
import type { DatabaseStatsTab } from '../../tabs/types'
import { largestCollections, sizeBarsOption, type SizeBar } from '../chart/chart-options'
import { LazyInsightsChart } from '../chart/LazyInsightsChart'
import { CollectionsTable } from './CollectionsTable'
import { SectionError } from './SectionError'
import { StatCard, StatDetail, StatSection } from './StatCard'
import { StatsErrorState } from './StatsErrorState'
import { useStats } from './stats-store'
import { StatsToolbar } from './StatsToolbar'

/** Collections drawn in the size chart. */
const CHART_COLLECTIONS = 15
const BAR_HEIGHT = 26

function SummaryCards({ summary }: { summary: DatabaseSummary }): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatBytes, formatNumber } = useFormat()
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
      <StatCard title={t('database.cards.dataSize')} value={formatBytes(summary.dataSize)} />
      <StatCard title={t('database.cards.storageSize')} value={formatBytes(summary.storageSize)}>
        {summary.totalSize !== undefined && (
          <StatDetail>
            {t('database.cards.totalSize', { size: formatBytes(summary.totalSize) })}
          </StatDetail>
        )}
      </StatCard>
      <StatCard title={t('database.cards.indexSize')} value={formatBytes(summary.indexSize)} />
      <StatCard title={t('database.cards.objects')} value={formatNumber(summary.objects)} />
      <StatCard
        title={t('database.cards.avgObjSize')}
        value={formatBytes(Math.round(summary.avgObjSize))}
      />
      <StatCard title={t('database.cards.collections')} value={formatNumber(summary.collections)} />
      <StatCard title={t('database.cards.views')} value={formatNumber(summary.views)} />
      <StatCard title={t('database.cards.indexes')} value={formatNumber(summary.indexes)} />
    </div>
  )
}

function SizeChart({ stats }: { stats: DatabaseStats }): React.JSX.Element | null {
  const { t } = useTranslation('insights')
  const { formatBytes } = useFormat()
  const theme = useChartTheme()
  const bars = useMemo(() => {
    const all: SizeBar[] = stats.collections.flatMap((row) =>
      row.storage
        ? [
            {
              name: row.name,
              storage: row.storage.storageSize,
              indexes: row.storage.totalIndexSize
            }
          ]
        : []
    )
    return largestCollections(all, CHART_COLLECTIONS)
  }, [stats.collections])
  const option = useMemo(
    () =>
      sizeBarsOption(bars, theme, {
        storage: t('database.chartStorage'),
        indexes: t('database.chartIndexes'),
        bytes: formatBytes
      }),
    [bars, theme, t, formatBytes]
  )
  if (bars.length === 0) return null
  return (
    <StatSection title={t('database.chartTitle')}>
      <div
        className="rounded-panel border border-border bg-surface p-3"
        style={{ height: 52 + bars.length * BAR_HEIGHT }}
      >
        <LazyInsightsChart
          option={option}
          label={t('database.chartLabel', { count: bars.length })}
        />
      </div>
    </StatSection>
  )
}

/**
 * Statistics of a database (features/database-statistics.md): `dbStats` totals, the largest
 * collections as a chart and every collection in a sortable table. Read when the tab is first
 * shown and on Refresh only.
 */
export function DatabaseStatsView({ tab }: { tab: DatabaseStatsTab }): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { connectionId, database } = tab
  const read = useCallback(
    () => window.api.stats.database({ connectionId, database }),
    [connectionId, database]
  )
  const { load, refresh } = useStats(tab.id, read)
  const data = load.state === 'ready' ? load.data : load.previous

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
      aria-label={t('database.tabLabel', { database })}
      onKeyDown={onKeyDown}
      className="flex h-full min-h-0 flex-col gap-2 px-4 pt-2 pb-4"
    >
      <StatsToolbar
        label={t('database.toolbarLabel')}
        loading={load.state === 'loading'}
        fetchedAt={data?.fetchedAt ?? null}
        onRefresh={refresh}
      />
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
          {data.summary ? (
            <SummaryCards summary={data.summary} />
          ) : (
            data.summaryError && (
              <SectionError error={data.summaryError} what={t('database.summaryUnavailable')} />
            )
          )}
          <SizeChart stats={data} />
          <StatSection title={t('database.tableTitle')}>
            {data.collectionsError ? (
              <SectionError
                error={data.collectionsError}
                what={t('database.collectionsUnavailable')}
              />
            ) : data.collections.length === 0 ? (
              <EmptyState icon={<DatabaseIcon />} title={t('database.empty')} />
            ) : (
              <>
                {data.truncated && (
                  <InlineStatus tone="neutral">
                    {t('database.truncated', {
                      shown: data.collections.length,
                      total: data.totalCollections
                    })}
                  </InlineStatus>
                )}
                <CollectionsTable
                  rows={data.collections}
                  label={t('database.tableLabel', { database })}
                  onOpen={(collection) =>
                    useTabsStore
                      .getState()
                      .openCollectionStatsTab({ connectionId, database, collection })
                  }
                />
              </>
            )}
          </StatSection>
        </div>
      )}
    </div>
  )
}
