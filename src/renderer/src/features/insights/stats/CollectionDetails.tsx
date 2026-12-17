import { useTranslation } from 'react-i18next'
import { fromIpc } from '@shared/bson-serialize'
import { formatShellValue } from '@shared/query/shell-format'
import type { CollectionOptionsSummary, CollectionStorage } from '@shared/types/stats'
import { Badge } from '@renderer/components/ui/Badge'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { useFormat } from '@renderer/lib/i18n'
import { share } from '../schema/schema-model'
import { StatCard, StatDetail, StatSection } from './StatCard'

/** Storage numbers of a collection as cards. */
export function StorageCards({ storage }: { storage: CollectionStorage }): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatBytes, formatNumber } = useFormat()
  const compression = storage.compression
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
      <StatCard title={t('collection.cards.count')} value={formatNumber(storage.count)}>
        {storage.shards > 1 && (
          <StatDetail>{t('collection.cards.shards', { count: storage.shards })}</StatDetail>
        )}
      </StatCard>
      <StatCard title={t('collection.cards.size')} value={formatBytes(storage.size)} />
      <StatCard title={t('collection.cards.storageSize')} value={formatBytes(storage.storageSize)}>
        {storage.freeStorageSize !== undefined && storage.freeStorageSize > 0 && (
          <StatDetail>
            {t('collection.cards.freeStorage', { size: formatBytes(storage.freeStorageSize) })}
          </StatDetail>
        )}
      </StatCard>
      <StatCard
        title={t('collection.cards.totalIndexSize')}
        value={formatBytes(storage.totalIndexSize)}
      >
        <StatDetail>{t('collection.cards.indexCount', { count: storage.nindexes })}</StatDetail>
      </StatCard>
      <StatCard
        title={t('collection.cards.avgObjSize')}
        value={formatBytes(Math.round(storage.avgObjSize))}
      />
      {compression && (
        <StatCard
          title={t('collection.cards.compression')}
          value={
            compression.ratio === undefined
              ? t('common.unknown')
              : t('collection.cards.compressionRatio', {
                  // Tiny collections can store less than they allocate: keep
                  // two significant digits there instead of showing "0.0".
                  ratio: formatNumber(
                    compression.ratio,
                    compression.ratio < 1
                      ? { maximumSignificantDigits: 2 }
                      : { minimumFractionDigits: 1, maximumFractionDigits: 1 }
                  )
                })
          }
        >
          {compression.compressor !== undefined && (
            <StatDetail>
              {compression.compressor === ''
                ? t('collection.cards.noCompressor')
                : t('collection.cards.compressor', { name: compression.compressor })}
            </StatDetail>
          )}
        </StatCard>
      )}
    </div>
  )
}

/** Limits of a capped collection and how full it is. */
export function CappedSection({
  options,
  storage
}: {
  options: CollectionOptionsSummary | undefined
  storage: CollectionStorage | undefined
}): React.JSX.Element | null {
  const { t } = useTranslation('insights')
  const { formatBytes, formatNumber } = useFormat()
  if (!options?.capped && !storage?.capped) return null
  const maxSize = storage?.maxSize ?? options?.size
  const max = storage?.max ?? options?.max
  const used = maxSize && storage ? share(storage.size, maxSize) : null
  return (
    <StatSection title={t('collection.capped.title')}>
      <ul className="flex flex-col gap-1 rounded-panel border border-border bg-surface px-4 py-3">
        {maxSize !== undefined && (
          <li>{t('collection.capped.maxSize', { size: formatBytes(maxSize) })}</li>
        )}
        {max !== undefined && <li>{t('collection.capped.maxDocuments', { count: max })}</li>}
        {used !== null && (
          <li className="text-fg-muted">
            {t('collection.capped.used', {
              share: formatNumber(used, { style: 'percent', maximumFractionDigits: 1 })
            })}
          </li>
        )}
      </ul>
    </StatSection>
  )
}

/** Time field, meta field and granularity of a time series collection. */
export function TimeSeriesSection({
  options
}: {
  options: CollectionOptionsSummary | undefined
}): React.JSX.Element | null {
  const { t } = useTranslation('insights')
  const ts = options?.timeseries
  if (!ts) return null
  const rows: [string, string | undefined][] = [
    [t('collection.timeseries.timeField'), ts.timeField],
    [t('collection.timeseries.metaField'), ts.metaField],
    [t('collection.timeseries.granularity'), ts.granularity]
  ]
  return (
    <StatSection title={t('collection.timeseries.title')}>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-panel border border-border bg-surface px-4 py-3">
        {rows
          .filter((row): row is [string, string] => row[1] !== undefined)
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-fg-muted">{label}</dt>
              <dd className="font-mono select-text">{value}</dd>
            </div>
          ))}
      </dl>
    </StatSection>
  )
}

/** The validator in shell syntax, with its level and action. */
export function ValidationSection({
  options
}: {
  options: CollectionOptionsSummary
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  return (
    <StatSection
      title={t('collection.validation.title')}
      actions={
        options.validator && (
          <>
            {options.validationLevel && (
              <Badge title={t('collection.validation.level')}>{options.validationLevel}</Badge>
            )}
            {options.validationAction && (
              <Badge
                tone={options.validationAction === 'error' ? 'accent' : 'warning'}
                title={t('collection.validation.action')}
              >
                {options.validationAction}
              </Badge>
            )}
          </>
        )
      }
    >
      {options.validator ? (
        <CodeBlock label={t('collection.validation.title')} language="shell">
          {formatShellValue(fromIpc(options.validator), 2)}
        </CodeBlock>
      ) : (
        <p className="text-fg-muted">{t('collection.validation.none')}</p>
      )}
    </StatSection>
  )
}

/** A view: its source and pipeline (no storage of its own). */
export function ViewSection({
  options
}: {
  options: CollectionOptionsSummary | undefined
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  return (
    <StatSection title={t('collection.view.title')}>
      <p>{t('collection.view.message', { source: options?.viewOn ?? '' })}</p>
      {options?.pipeline && (
        <CodeBlock label={t('collection.view.pipeline')} language="shell">
          {formatShellValue(fromIpc(options.pipeline), 2)}
        </CodeBlock>
      )}
    </StatSection>
  )
}
