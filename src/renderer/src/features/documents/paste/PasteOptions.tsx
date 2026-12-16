import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  PASTE_ID_MODES,
  PASTE_NUMERIC_MODES,
  type PasteIdMode,
  type PasteNumericMode
} from '@shared/types/paste'

interface RadioGroupProps<T extends string> {
  legend: string
  options: readonly T[]
  value: T
  label: (option: T) => string
  onChange: (value: T) => void
  disabled?: boolean
}

function RadioGroup<T extends string>({
  legend,
  options,
  value,
  label,
  onChange,
  disabled
}: RadioGroupProps<T>): React.JSX.Element {
  const name = useId()
  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-ui-sm text-fg-muted">{legend}</legend>
      {options.map((option) => (
        <label key={option} className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => onChange(option)}
            className="accent-accent"
          />
          {label(option)}
        </label>
      ))}
    </fieldset>
  )
}

interface PasteOptionsProps {
  idMode: PasteIdMode
  onIdModeChange: (mode: PasteIdMode) => void
  numeric: PasteNumericMode
  onNumericChange: (mode: PasteNumericMode) => void
  disabled?: boolean
}

/** `_id` handling and *Numeric types*. */
export function PasteOptions({
  idMode,
  onIdModeChange,
  numeric,
  onNumericChange,
  disabled
}: PasteOptionsProps): React.JSX.Element {
  const { t } = useTranslation('paste')
  return (
    <div className="flex flex-col gap-4">
      <RadioGroup
        legend={t('idMode.label')}
        options={PASTE_ID_MODES}
        value={idMode}
        label={(mode) => t(`idMode.${mode}`)}
        onChange={onIdModeChange}
        disabled={disabled}
      />
      <RadioGroup
        legend={t('numeric.label')}
        options={PASTE_NUMERIC_MODES}
        value={numeric}
        label={(mode) => t(`numeric.${mode}`)}
        onChange={onNumericChange}
        disabled={disabled}
      />
    </div>
  )
}
