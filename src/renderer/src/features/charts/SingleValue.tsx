import { useTranslation } from 'react-i18next'
import type { SingleSettings } from './settings'
import type { SingleShape } from './shape-types'

interface SingleValueProps {
  shape: SingleShape
  settings: SingleSettings
  formatNumber: (value: number) => string
}

/** The single value: a large number, what it is and how many documents it comes from. */
export function SingleValue({
  shape,
  settings,
  formatNumber
}: SingleValueProps): React.JSX.Element {
  const { t } = useTranslation('charts')
  const value = shape.value === null ? '–' : (shape.exact ?? formatNumber(shape.value))
  const caption =
    settings.aggregate === 'count'
      ? t('single.count')
      : t('single.of', { aggregate: t(`aggregate.${settings.aggregate}`), field: settings.field })
  return (
    <figure className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <span
        className="text-[3.5rem] leading-none font-semibold text-fg tabular-nums"
        title={shape.exact}
      >
        {value}
      </span>
      <figcaption className="flex flex-col gap-1">
        <span className="text-fg">{caption}</span>
        <span className="text-ui-sm text-fg-muted">
          {t('single.from', { count: shape.plotted })}
        </span>
      </figcaption>
    </figure>
  )
}
