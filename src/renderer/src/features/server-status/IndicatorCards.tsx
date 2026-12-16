import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ServerStatusSnapshot } from '@shared/types/server-status'
import { useFormat } from '@renderer/lib/i18n'
import type { RatePoint } from './metrics'
import { peakTotal } from './metrics'

const MIB = 1024 * 1024

function Card({
  title,
  value,
  children
}: {
  title: string
  value: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-1 rounded-panel border border-border bg-surface p-4"
    >
      <h3 className="text-ui-sm text-fg-muted">{title}</h3>
      <p className="text-[1.75rem] leading-tight font-semibold break-words text-fg tabular-nums">
        {value}
      </p>
      {children}
    </section>
  )
}

function Detail({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="text-ui-sm break-words text-fg-muted">{children}</p>
}

/** Connections, operations per second, memory and cache, network (mockup 06). */
export function IndicatorCards({
  snapshot,
  rates
}: {
  snapshot: ServerStatusSnapshot
  rates: readonly RatePoint[]
}): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { formatNumber, formatBytes } = useFormat()
  const last = rates[rates.length - 1]
  const dash = t('indicators.none')
  const { connections, memory, cache } = snapshot
  const cacheShare = cache && cache.maxBytes > 0 ? cache.bytesInCache / cache.maxBytes : null

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Card title={t('indicators.connections')} value={formatNumber(connections.current)}>
        <Detail>
          {connections.active === undefined
            ? t('indicators.available', { available: connections.available })
            : t('indicators.availableActive', {
                available: connections.available,
                active: connections.active
              })}
        </Detail>
      </Card>
      <Card
        title={t('indicators.opsPerSecond')}
        value={last ? formatNumber(last.total, { maximumFractionDigits: 0 }) : dash}
      >
        <Detail>
          {rates.length > 0
            ? t('indicators.peak', { peak: Math.round(peakTotal(rates)) })
            : t('indicators.waiting')}
        </Detail>
      </Card>
      <Card
        title={t('indicators.memory')}
        value={memory.residentMb === undefined ? dash : formatBytes(memory.residentMb * MIB)}
      >
        {cache && cacheShare !== null && (
          <>
            <div
              role="meter"
              aria-label={t('indicators.cacheMeter')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(cacheShare * 100)}
              className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted"
            >
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${Math.min(100, cacheShare * 100)}%` }}
              />
            </div>
            <Detail>
              {t('indicators.cache', {
                used: formatBytes(cache.bytesInCache),
                max: formatBytes(cache.maxBytes)
              })}
            </Detail>
          </>
        )}
      </Card>
      <Card
        title={t('indicators.network')}
        value={
          last
            ? t('indicators.networkValue', {
                in: formatBytes(last.bytesInPerSec),
                out: formatBytes(last.bytesOutPerSec)
              })
            : dash
        }
      >
        <Detail>{t('indicators.perSecond')}</Detail>
      </Card>
    </div>
  )
}
