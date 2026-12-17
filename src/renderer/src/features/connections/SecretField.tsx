import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'

export interface SecretFieldProps {
  label: string
  /** A value is stored in the keychain for this secret. */
  stored: boolean
  /** string = new value, null = remove the stored one, undefined = keep it. */
  value: string | null | undefined
  onChange: (value: string | null | undefined) => void
  /** Already translated help text under the field. */
  hint?: string
}

/**
 * Password-like input that never shows the stored secret: it shows "•••• stored" and only
 * reports a change when the user types a new value or clears it.
 */
export function SecretField({
  label,
  stored,
  value,
  onChange,
  hint
}: SecretFieldProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const cleared = value === null
  const placeholder = cleared
    ? t('secret.willBeCleared')
    : stored && value === undefined
      ? t('secret.storedPlaceholder')
      : ''

  return (
    <Field label={label} hint={cleared ? t('secret.clearedHint') : hint}>
      {(ids) => (
        <div className="flex gap-2">
          <Input
            id={ids.id}
            type="password"
            autoComplete="new-password"
            spellCheck={false}
            value={typeof value === 'string' ? value : ''}
            placeholder={placeholder}
            aria-describedby={ids.describedBy}
            onChange={(event) =>
              onChange(event.target.value === '' ? undefined : event.target.value)
            }
            className="flex-1"
          />
          {cleared ? (
            <Button onClick={() => onChange(undefined)}>{t('secret.undoClear')}</Button>
          ) : (
            (stored || typeof value === 'string') && (
              <Button onClick={() => onChange(stored ? null : undefined)}>
                {t('secret.clear')}
              </Button>
            )
          )}
        </div>
      )}
    </Field>
  )
}
