import { useTranslation } from 'react-i18next'
import {
  ENVIRONMENT_BAR_COLORS,
  WARNING_BAR_COLOR_MODES
} from '@shared/connections/warning-bar-color'
import { CONNECTION_COLORS, type AppearanceConfig } from '@shared/types/connection'

export interface WarningBarColorPickerProps {
  appearance: AppearanceConfig
  onChange: (warningBarColor: string) => void
  labelId: string
}

/**
 * Colour of the warning bar: "Same as environment", "Same as connection colour" (each with
 * a dot of the colour it resolves to) or a palette swatch. Radio semantics.
 */
export function WarningBarColorPicker({
  appearance,
  onChange,
  labelId
}: WarningBarColorPickerProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const value = appearance.warningBarColor
  const environmentColor = ENVIRONMENT_BAR_COLORS[appearance.environment]
  const resolved: Record<(typeof WARNING_BAR_COLOR_MODES)[number], string> = {
    environment: environmentColor,
    connection: appearance.color ?? environmentColor
  }
  const modeLabel = {
    environment: t('safety.barColorEnvironment'),
    connection: t('safety.barColorConnection')
  }

  return (
    <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap items-center gap-2">
      {WARNING_BAR_COLOR_MODES.map((mode) => {
        const selected = value === mode
        return (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(mode)}
            className={`inline-flex min-h-7 items-center gap-2 rounded-md border py-0.5 pr-2.5 pl-2 text-ui-sm ${
              selected
                ? 'border-border-strong bg-surface-muted font-medium text-fg'
                : 'border-border text-fg-muted hover:bg-hover hover:text-fg'
            }`}
          >
            <span
              aria-hidden="true"
              style={{ backgroundColor: resolved[mode] }}
              className="size-3 shrink-0 rounded-full"
            />
            {modeLabel[mode]}
          </button>
        )
      })}
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />
      {CONNECTION_COLORS.map((color, index) => {
        const selected = value === color
        const name = t('safety.colorOption', { index: index + 1 })
        return (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={name}
            title={name}
            onClick={() => onChange(color)}
            style={{ backgroundColor: color }}
            className={`size-5 rounded-full ${selected ? 'ring-2 ring-fg ring-offset-2 ring-offset-surface' : ''}`}
          />
        )
      })}
    </div>
  )
}
