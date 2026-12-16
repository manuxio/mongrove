import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Field } from '@renderer/components/ui/Field'
import { Input } from '@renderer/components/ui/Input'
import { copyText } from '@renderer/lib/clipboard'
import { generatePassword, passwordStrength, type PasswordStrength } from './users-model'

/** Segments of the strength bar, weakest first. */
const LEVELS: readonly PasswordStrength[] = ['weak', 'fair', 'strong']

const STRENGTH_TONE: Record<PasswordStrength, string> = {
  empty: 'text-fg-muted',
  weak: 'text-danger',
  fair: 'text-warning',
  strong: 'text-success'
}

/**
 * Password field with *Generate* (24 random characters from crypto.getRandomValues),
 * *Show* / *Hide*, *Copy* and a strength hint. The value lives only in the dialog that owns
 * it: closing the dialog drops it.
 */
export function PasswordInput({
  label,
  value,
  onChange,
  error,
  autoFocus = false
}: {
  label: string
  value: string
  onChange: (value: string) => void
  /** Already translated. */
  error?: string
  autoFocus?: boolean
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const [visible, setVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const strength = passwordStrength(value)

  const generate = (): void => {
    onChange(generatePassword((buffer) => crypto.getRandomValues(buffer)))
    // A generated password must be seen (or copied) to be used.
    setVisible(true)
    setCopied(false)
  }

  return (
    <Field
      label={label}
      error={error}
      hint={strength === 'empty' ? undefined : t(`password.strength.${strength}`)}
    >
      {(ids) => (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap gap-2">
            <Input
              id={ids.id}
              aria-describedby={ids.describedBy}
              type={visible ? 'text' : 'password'}
              value={value}
              onChange={(event) => {
                onChange(event.target.value)
                setCopied(false)
              }}
              autoComplete="new-password"
              spellCheck={false}
              autoFocus={autoFocus}
              invalid={!!error}
              mono
              className="min-w-48 flex-1"
            />
            <Button onClick={generate}>{t('password.generate')}</Button>
            <Button variant="ghost" aria-pressed={visible} onClick={() => setVisible((v) => !v)}>
              {visible ? t('password.hide') : t('password.show')}
            </Button>
            <Button
              variant="ghost"
              disabled={value === ''}
              onClick={() =>
                void copyText(value).then(
                  () => setCopied(true),
                  () => setCopied(false)
                )
              }
            >
              {copied ? t('password.copied') : t('password.copy')}
            </Button>
          </div>
          {strength !== 'empty' && (
            <div
              aria-hidden="true"
              className={`flex h-1 gap-1 ${STRENGTH_TONE[strength]}`}
              data-strength={strength}
            >
              {LEVELS.map((level, i) => (
                <span
                  key={level}
                  className={`h-full flex-1 rounded-full ${
                    i <= LEVELS.indexOf(strength) ? 'bg-current' : 'bg-border'
                  }`}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </Field>
  )
}
