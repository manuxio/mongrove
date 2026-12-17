import { RadioGroup } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { ChartTypeIcon } from './chart-icons'
import { CHART_TYPES, type ChartType } from './settings'

/** The chart types as cards with an icon (radio group, arrow keys move). */
export function ChartTypePicker({
  value,
  onChange
}: {
  value: ChartType
  onChange: (type: ChartType) => void
}): React.JSX.Element {
  const { t } = useTranslation('charts')
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => {
        const type = CHART_TYPES.find((candidate) => candidate === next)
        if (type) onChange(type)
      }}
      aria-label={t('settings.chartType')}
      className="grid grid-cols-2 gap-1.5"
    >
      {CHART_TYPES.map((type) => (
        <RadioGroup.Item
          key={type}
          value={type}
          className="flex min-h-control items-center gap-2 rounded-control border border-border px-2 py-1.5 text-left text-ui-sm text-fg-muted hover:bg-hover hover:text-fg data-[state=checked]:border-accent data-[state=checked]:bg-accent-subtle data-[state=checked]:text-accent-text"
        >
          <ChartTypeIcon type={type} className="size-4 shrink-0" />
          <span className="min-w-0 break-words">{t(`types.${type}`)}</span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}
