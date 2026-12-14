import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'

export interface SecretFieldProps {
  label: string
  /** A value is stored in the keychain for this secret. */
  stored: boolean
  /** string = new value, null = remove the stored one, undefined = keep it. */
  value: string | null | undefined
  onChange: (value: string | null | undefined) => void
}

/**
 * Password-like input that never shows the stored secret: it shows "•••• stored" and only
 * reports a change when the user types a new value or clears it.
 */
export function SecretField({
  label,
  stored,
  value,
  onChange
}: SecretFieldProps): React.JSX.Element {
  const { t } = useTranslation('connections')
  const id = useId()
  const hintId = `${id}-hint`
  const cleared = value === null
  const placeholder = cleared
    ? t('secret.willBeCleared')
    : stored && value === undefined
      ? t('secret.storedPlaceholder')
      : ''

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="break-words text-fg-muted">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          value={typeof value === 'string' ? value : ''}
          placeholder={placeholder}
          aria-describedby={cleared ? hintId : undefined}
          onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value)}
          className="h-9 w-full min-w-0 flex-1 rounded-md border border-border-strong bg-surface px-2.5 text-fg placeholder:text-fg-muted focus:border-focus focus:outline-none"
        />
        {cleared ? (
          <Button variant="ghost" onClick={() => onChange(undefined)}>
            {t('secret.undoClear')}
          </Button>
        ) : (
          (stored || typeof value === 'string') && (
            <Button variant="ghost" onClick={() => onChange(stored ? null : undefined)}>
              {t('secret.clear')}
            </Button>
          )
        )}
      </div>
      {cleared && (
        <p id={hintId} className="text-ui-sm break-words text-fg-muted">
          {t('secret.clearedHint')}
        </p>
      )}
    </div>
  )
}
