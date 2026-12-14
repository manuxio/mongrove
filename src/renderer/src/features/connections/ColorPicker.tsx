import { useTranslation } from 'react-i18next'
import { CONNECTION_COLORS } from '@shared/types/connection'

export interface ColorPickerProps {
  value: string | null
  onChange: (color: string | null) => void
  labelId: string
}

/** Palette of connection colours plus "no colour" (radio semantics). */
export function ColorPicker({ value, onChange, labelId }: ColorPickerProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const options: (string | null)[] = [...CONNECTION_COLORS, null]
  return (
    <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-2">
      {options.map((color, index) => {
        const selected = color === value
        return (
          <button
            key={color ?? 'none'}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={color ? t('safety.colorOption', { index: index + 1 }) : t('safety.noColor')}
            title={color ? t('safety.colorOption', { index: index + 1 }) : t('safety.noColor')}
            onClick={() => onChange(color)}
            style={color ? { backgroundColor: color } : undefined}
            className={`size-7 rounded-full ${color ? '' : 'border-2 border-dashed border-border-strong'} ${selected ? 'ring-2 ring-fg ring-offset-2 ring-offset-surface' : ''}`}
          />
        )
      })}
    </div>
  )
}
