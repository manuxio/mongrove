import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { OP_TYPES, type OpType } from '@shared/types/server-status'
import { useFormat } from '@renderer/lib/i18n'
import { useIsDarkTheme } from '../environment/useIsDarkTheme'
import { CHART_WINDOW_MS, niceMax, type RatePoint } from './metrics'

/**
 * Series colours: fixed categorical order, validated for colour-vision deficiencies on
 * both surfaces; the legend and the tooltip name every series, so colour is never alone.
 */
const SERIES_COLORS: Record<'light' | 'dark', Record<OpType, string>> = {
  light: {
    query: '#257de0',
    insert: '#f47230',
    update: '#00b894',
    delete: '#f2a600',
    getmore: '#ee7fac',
    command: '#008a17'
  },
  dark: {
    query: '#338ced',
    insert: '#e76624',
    update: '#00a888',
    delete: '#d28e05',
    getmore: '#e24d8b',
    command: '#0aac23'
  }
}

const WIDTH = 600
const HEIGHT = 180

/**
 * Operations per second by type over the last 15 minutes (mockup 06), computed from the
 * `opcounters` deltas. Plain SVG; hover shows a crosshair and the values at that time.
 */
export function OpsChart({ rates }: { rates: readonly RatePoint[] }): React.JSX.Element {
  const { t } = useTranslation('serverStatus')
  const { formatNumber, formatDateTime } = useFormat()
  const colors = SERIES_COLORS[useIsDarkTheme() ? 'dark' : 'light']
  const plotRef = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)

  const end = rates[rates.length - 1]?.at ?? 0
  const start = end - CHART_WINDOW_MS
  const visible = useMemo(() => rates.filter((p) => p.at >= start), [rates, start])
  const max = niceMax(Math.max(0, ...visible.flatMap((p) => OP_TYPES.map((type) => p.ops[type]))))
  const x = (at: number): number => ((at - start) / CHART_WINDOW_MS) * WIDTH
  const y = (value: number): number => HEIGHT - (value / max) * HEIGHT

  const paths = OP_TYPES.map((type) => ({
    type,
    d: visible
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.at).toFixed(1)},${y(p.ops[type]).toFixed(1)}`)
      .join(' ')
  }))

  const onMove = (event: MouseEvent<HTMLDivElement>): void => {
    const box = plotRef.current?.getBoundingClientRect()
    if (!box || visible.length === 0) return
    const at = start + ((event.clientX - box.left) / box.width) * CHART_WINDOW_MS
    let best = 0
    visible.forEach((p, i) => {
      if (Math.abs(p.at - at) < Math.abs((visible[best]?.at ?? 0) - at)) best = i
    })
    setHover(best)
  }

  const hovered = hover === null ? undefined : visible[hover]
  const time = (at: number): string => formatDateTime(at, { timeStyle: 'short' })
  const rate = (value: number): string =>
    formatNumber(value, { maximumFractionDigits: value < 10 ? 1 : 0 })

  return (
    <section
      aria-label={t('chart.title')}
      className="flex min-w-0 flex-col gap-3 rounded-panel border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-fg">{t('chart.title')}</h3>
        <ul aria-label={t('chart.legend')} className="flex flex-wrap gap-x-3 gap-y-1">
          {OP_TYPES.map((type) => (
            <li key={type} className="flex items-center gap-1.5 text-ui-sm text-fg-muted">
              <span
                aria-hidden="true"
                className="h-0.5 w-3 rounded-full"
                style={{ backgroundColor: colors[type] }}
              />
              {t(`chart.type.${type}`)}
            </li>
          ))}
        </ul>
      </div>
      {visible.length === 0 ? (
        <p className="flex h-44 items-center justify-center text-fg-muted">{t('chart.waiting')}</p>
      ) : (
        <div className="flex gap-2">
          <div className="flex h-44 flex-col justify-between text-right text-ui-xs text-fg-muted tabular-nums">
            <span>{rate(max)}</span>
            <span>{rate(max / 2)}</span>
            <span>{rate(0)}</span>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div
              ref={plotRef}
              className="relative h-44"
              onMouseMove={onMove}
              onMouseLeave={() => setHover(null)}
            >
              <svg
                viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
                preserveAspectRatio="none"
                className="absolute inset-0 size-full overflow-visible"
                role="img"
                aria-label={t('chart.description', {
                  total: rate(visible[visible.length - 1]?.total ?? 0)
                })}
              >
                {[0, 0.5, 1].map((f) => (
                  <line
                    key={f}
                    x1={0}
                    x2={WIDTH}
                    y1={HEIGHT * f}
                    y2={HEIGHT * f}
                    stroke="var(--color-border)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {paths.map(({ type, d }) => (
                  <path
                    key={type}
                    d={d}
                    fill="none"
                    stroke={colors[type]}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
                {hovered && (
                  <line
                    x1={x(hovered.at)}
                    x2={x(hovered.at)}
                    y1={0}
                    y2={HEIGHT}
                    stroke="var(--color-fg-muted)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
              </svg>
              {hovered && (
                <div
                  role="tooltip"
                  className="pointer-events-none absolute top-0 z-10 flex min-w-36 flex-col gap-0.5 rounded-control border border-border bg-popover p-2 text-ui-sm shadow-md"
                  style={
                    x(hovered.at) > WIDTH / 2
                      ? { right: `${100 - (x(hovered.at) / WIDTH) * 100 + 1}%` }
                      : { left: `${(x(hovered.at) / WIDTH) * 100 + 1}%` }
                  }
                >
                  <span className="font-medium text-fg">{time(hovered.at)}</span>
                  {OP_TYPES.map((type) => (
                    <span key={type} className="flex items-center gap-1.5 text-fg-muted">
                      <span
                        aria-hidden="true"
                        className="size-2 rounded-full"
                        style={{ backgroundColor: colors[type] }}
                      />
                      <span className="flex-1">{t(`chart.type.${type}`)}</span>
                      <span className="text-fg tabular-nums">{rate(hovered.ops[type])}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-between text-ui-xs text-fg-muted tabular-nums">
              <span>{time(start)}</span>
              <span>{time(start + CHART_WINDOW_MS / 3)}</span>
              <span>{time(start + (2 * CHART_WINDOW_MS) / 3)}</span>
              <span>{t('chart.now')}</span>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
