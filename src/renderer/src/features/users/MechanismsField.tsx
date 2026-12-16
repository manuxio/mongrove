import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { USER_MECHANISMS, type UserMechanism } from '@shared/types/users'
import { FieldHint } from '@renderer/components/ui/Field'
import { toggleMechanism } from './users-model'

/** SCRAM-SHA-256 / SCRAM-SHA-1 checkboxes (at least one stays checked). */
export function MechanismsField({
  value,
  onChange,
  disabled = false,
  hint
}: {
  value: readonly UserMechanism[]
  onChange: (value: UserMechanism[]) => void
  disabled?: boolean
  /** Already translated. */
  hint?: string
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const id = useId()
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-1"
      aria-describedby={hint ? `${id}-hint` : undefined}
    >
      <legend className="mb-1 text-fg-muted">{t('mechanisms.label')}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        {USER_MECHANISMS.map((mechanism) => {
          const checked = value.includes(mechanism)
          // The last checked mechanism cannot be unchecked: a user needs one.
          const last = checked && value.length === 1
          return (
            <label key={mechanism} className="flex items-center gap-2 text-fg">
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={checked}
                disabled={disabled || last}
                onChange={(event) =>
                  onChange(toggleMechanism(value, mechanism, event.target.checked))
                }
              />
              <span className="font-mono text-ui-sm">{mechanism}</span>
            </label>
          )
        })}
      </div>
      {hint && <FieldHint id={`${id}-hint`}>{hint}</FieldHint>}
    </fieldset>
  )
}
