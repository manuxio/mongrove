import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fromIpc, type EjsonPayload } from '@shared/bson-serialize'
import { formatShellValue } from '@shared/query/shell-format'
import {
  SCHEMA_TOP_VALUE_LENGTH,
  type AnalyzedField,
  type SchemaTypeShare
} from '@shared/types/schema-analysis'
import { Button } from '@renderer/components/ui/Button'
import { CheckIcon } from '@renderer/components/ui/icons'
import { copyText } from '@renderer/lib/clipboard'
import { useFormat } from '@renderer/lib/i18n'
import { CopyIcon } from '../../results/icons'
import { existsFilter, share } from './schema-model'
import { HistogramChart } from './HistogramChart'

function Block({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <section aria-label={title} className="flex flex-col gap-1.5 border-t border-border pt-3">
      <h3 className="text-ui-sm font-semibold text-fg-muted">{title}</h3>
      {children}
    </section>
  )
}

function usePercent(): (value: number) => string {
  const { formatNumber } = useFormat()
  return (value) =>
    formatNumber(value, {
      style: 'percent',
      maximumFractionDigits: value < 0.995 && value > 0 ? 1 : 0
    })
}

/** A labelled bar: name, count and share. */
function ShareBar({
  label,
  count,
  total,
  mono = true,
  title
}: {
  label: ReactNode
  count: number
  total: number
  mono?: boolean
  title?: string
}): React.JSX.Element {
  const { formatNumber } = useFormat()
  const percent = usePercent()
  const part = share(count, total)
  return (
    <li
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5"
      title={title}
    >
      <span className={`min-w-0 truncate ${mono ? 'font-mono text-ui-sm' : ''}`}>{label}</span>
      <span className="text-ui-sm text-fg-muted tabular-nums">
        {formatNumber(count)} · {percent(part)}
      </span>
      <span
        aria-hidden="true"
        className="col-span-2 h-1 overflow-hidden rounded-full bg-surface-muted"
      >
        <span className="block h-full rounded-full bg-accent" style={{ width: `${part * 100}%` }} />
      </span>
    </li>
  )
}

function TypeList({
  types,
  total
}: {
  types: SchemaTypeShare[]
  total: number
}): React.JSX.Element {
  return (
    <ul className="flex flex-col gap-2">
      {types.map((type) => (
        <ShareBar key={type.type} label={type.type} count={type.count} total={total} />
      ))}
    </ul>
  )
}

/** Shell syntax of a value from the sample (exact BSON type: NumberLong, ISODate…). */
function shell(value: EjsonPayload): string {
  return formatShellValue(fromIpc(value))
}

function MinMax({ min, max }: { min: string; max: string }): React.JSX.Element {
  const { t } = useTranslation('insights')
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5">
      <dt className="text-fg-muted">{t('schema.detail.min')}</dt>
      <dd className="font-mono text-ui-sm break-all select-text">{min}</dd>
      <dt className="text-fg-muted">{t('schema.detail.max')}</dt>
      <dd className="font-mono text-ui-sm break-all select-text">{max}</dd>
    </dl>
  )
}

/** The header of the detail panel: path, Copy path and Filter on this field. */
function DetailHeader({
  path,
  onFilter
}: {
  path: string
  onFilter: (filter: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  const [copied, setCopied] = useState(false)
  const filter = existsFilter(path)
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-mono font-semibold break-all text-fg select-text">{path}</h2>
      <div className="flex flex-wrap gap-1">
        <Button
          size="sm"
          onClick={() =>
            void copyText(path).then(
              () => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              },
              () => undefined
            )
          }
        >
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
          {copied ? t('schema.detail.copied') : t('schema.detail.copyPath')}
        </Button>
        <Button
          size="sm"
          onClick={() => onFilter(filter)}
          title={t('schema.detail.filterOnTooltip', { filter })}
        >
          {t('schema.detail.filterOn')}
        </Button>
      </div>
    </div>
  )
}

/**
 * Details of the selected field: presence, types, distinct values and, per type, ranges,
 * histograms, string lengths and most frequent values, array lengths.
 */
export function FieldDetail({
  field,
  sampled,
  onFilter
}: {
  field: AnalyzedField
  sampled: number
  onFilter: (filter: string) => void
}): React.JSX.Element {
  const { t } = useTranslation('insights')
  const { formatNumber, formatDateTime } = useFormat()
  const percent = usePercent()
  const { numbers, dates, objectIds, strings, booleans, arrays } = field
  const dateText = (payload: EjsonPayload): string => {
    const value = fromIpc<unknown>(payload)
    return value instanceof Date
      ? formatDateTime(value, { dateStyle: 'medium', timeStyle: 'medium' })
      : shell(payload)
  }
  return (
    <div
      role="region"
      aria-label={t('schema.detail.label', { field: field.path })}
      className="flex flex-col gap-3"
    >
      <DetailHeader path={field.path} onFilter={onFilter} />
      <p className="text-fg-muted">
        {t('schema.detail.presence', {
          share: percent(share(field.count, sampled)),
          count: field.count,
          sampled
        })}
        {field.values > field.count && (
          <span className="block">{t('schema.detail.values', { count: field.values })}</span>
        )}
      </p>
      <Block title={t('schema.detail.types')}>
        <TypeList types={field.types} total={field.values} />
      </Block>
      <Block title={t('schema.detail.distinct')}>
        <p>
          {field.distinctEstimated
            ? t('schema.detail.distinctEstimate', { count: field.distinct })
            : t('schema.detail.distinctExact', { count: field.distinct })}
        </p>
      </Block>
      {numbers && (
        <Block title={t('schema.detail.numbers')}>
          <MinMax min={shell(numbers.min)} max={shell(numbers.max)} />
          <HistogramChart histogram={numbers.histogram} kind="numbers" field={field.path} />
        </Block>
      )}
      {dates && (
        <Block title={t('schema.detail.dates')}>
          <MinMax min={dateText(dates.min)} max={dateText(dates.max)} />
          <HistogramChart histogram={dates.histogram} kind="dates" field={field.path} />
        </Block>
      )}
      {objectIds && (
        <Block title={t('schema.detail.objectIds')}>
          <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5">
            <dt className="text-fg-muted">{t('schema.detail.firstTime')}</dt>
            <dd className="tabular-nums">
              {formatDateTime(new Date(objectIds.firstTime), {
                dateStyle: 'medium',
                timeStyle: 'medium'
              })}
            </dd>
            <dt className="text-fg-muted">{t('schema.detail.lastTime')}</dt>
            <dd className="tabular-nums">
              {formatDateTime(new Date(objectIds.lastTime), {
                dateStyle: 'medium',
                timeStyle: 'medium'
              })}
            </dd>
          </dl>
          <MinMax min={shell(objectIds.min)} max={shell(objectIds.max)} />
          <HistogramChart histogram={objectIds.histogram} kind="objectIds" field={field.path} />
        </Block>
      )}
      {strings && (
        <Block title={t('schema.detail.strings')}>
          <p>
            <span className="text-fg-muted">{t('schema.detail.length')}: </span>
            {t('schema.detail.lengthRange', { min: strings.minLength, max: strings.maxLength })}
          </p>
          {strings.top.length > 0 && (
            <>
              <h4 className="text-ui-sm text-fg-muted">{t('schema.detail.topValues')}</h4>
              <ul className="flex flex-col gap-2">
                {strings.top.map((top) => (
                  <ShareBar
                    key={top.value}
                    label={
                      top.value === '' ? (
                        <span className="text-fg-muted italic">
                          {t('schema.detail.emptyString')}
                        </span>
                      ) : (
                        `${top.value}${top.truncated ? '…' : ''}`
                      )
                    }
                    title={
                      top.truncated
                        ? t('schema.detail.truncatedValue', { length: SCHEMA_TOP_VALUE_LENGTH })
                        : top.value
                    }
                    count={top.count}
                    total={strings.count}
                  />
                ))}
              </ul>
              {!strings.exact && (
                <p className="text-ui-xs text-fg-muted">{t('schema.detail.topValuesInexact')}</p>
              )}
            </>
          )}
        </Block>
      )}
      {booleans && (
        <Block title={t('schema.detail.booleans')}>
          <ul className="flex flex-col gap-2">
            <ShareBar
              label={t('schema.detail.trueCount')}
              count={booleans.trueCount}
              total={booleans.trueCount + booleans.falseCount}
            />
            <ShareBar
              label={t('schema.detail.falseCount')}
              count={booleans.falseCount}
              total={booleans.trueCount + booleans.falseCount}
            />
          </ul>
        </Block>
      )}
      {arrays && (
        <Block title={t('schema.detail.arrays')}>
          <p>
            {t('schema.detail.arrayLength', {
              min: arrays.minLength,
              max: arrays.maxLength,
              average: formatNumber(arrays.averageLength, { maximumFractionDigits: 1 })
            })}
          </p>
          {arrays.elementTypes.length > 0 && (
            <>
              <h4 className="text-ui-sm text-fg-muted">{t('schema.detail.elementTypes')}</h4>
              <TypeList
                types={arrays.elementTypes}
                total={arrays.elementTypes.reduce((sum, type) => sum + type.count, 0)}
              />
            </>
          )}
        </Block>
      )}
    </div>
  )
}
