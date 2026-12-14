import { RadioGroup } from 'radix-ui'
import { useTranslation } from 'react-i18next'
import { ACCENT_IDS, type AccentId } from '@shared/types/settings'
import { ACCENTS } from '../../app/accents'
import { CheckIcon } from './SettingsIcon'
import type { RowA11y } from './SettingRow'

interface AccentPickerProps extends RowA11y {
  value: AccentId
  onChange: (value: AccentId) => void
}

/** Accent colour swatches with their names (radio group: arrow keys move and select). */
export function AccentPicker({
  value,
  onChange,
  labelId,
  hintId
}: AccentPickerProps): React.JSX.Element {
  const { t } = useTranslation('settings')
  return (
    <RadioGroup.Root
      value={value}
      onValueChange={(next) => {
        const id = ACCENT_IDS.find((candidate) => candidate === next)
        if (id) onChange(id)
      }}
      aria-labelledby={labelId}
      aria-describedby={hintId}
      className="flex flex-wrap gap-1.5"
    >
      {ACCENT_IDS.map((id) => (
        <RadioGroup.Item
          key={id}
          value={id}
          className="inline-flex min-h-8 items-center gap-2 rounded-md border border-border py-1 pr-2.5 pl-1.5 text-fg-muted hover:bg-hover hover:text-fg data-[state=checked]:border-border-strong data-[state=checked]:bg-surface-muted data-[state=checked]:text-fg"
        >
          <Swatch id={id} checked={id === value} />
          <span className="break-words">{t(`accent.names.${id}`)}</span>
        </RadioGroup.Item>
      ))}
    </RadioGroup.Root>
  )
}

/** The preset's accent in the current theme, with a check mark when selected. */
function Swatch({ id, checked }: { id: AccentId; checked: boolean }): React.JSX.Element {
  const { light, dark } = ACCENTS[id]
  return (
    <span className="relative inline-flex size-5 shrink-0" aria-hidden="true">
      {[light, dark].map((palette, index) => (
        <span
          key={index}
          style={{ backgroundColor: palette.accent, color: palette['accent-fg'] }}
          className={`size-5 items-center justify-center rounded-full ${index === 0 ? 'inline-flex dark:hidden' : 'hidden dark:inline-flex'}`}
        >
          {checked && <CheckIcon className="text-xs" />}
        </span>
      ))}
    </span>
  )
}
