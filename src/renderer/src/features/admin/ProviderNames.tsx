import { useState, type ReactNode } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  MAX_PROVIDER_NAMES_PER_GROUP,
  MAX_PROVIDER_NAME_LENGTH,
  type AdminGroup
} from '@shared/types/auth'
import { Button } from '@renderer/components/ui/Button'
import { Field } from '@renderer/components/ui/Field'
import { IconButton } from '@renderer/components/ui/IconButton'
import { Input } from '@renderer/components/ui/Input'
import { CloseIcon } from '@renderer/components/ui/icons'

/**
 * A raw value of a groups claim (provider name, sign-in value): monospaced, on a chip, and
 * wrapped anywhere (LDAP DNs and GUIDs have no spaces). An optional action sits at its end.
 */
export function ValueChip({
  children,
  action
}: {
  children: string
  action?: ReactNode
}): React.JSX.Element {
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-chip bg-surface-muted py-0.5 pr-0.5 pl-1.5 font-mono text-ui-sm ring-1 ring-border ring-inset">
      <span className={`min-w-0 break-all select-text ${action ? '' : 'pr-1'}`}>{children}</span>
      {action}
    </span>
  )
}

/** Why a candidate provider name cannot be added (a translated message), or null. */
export function providerNameProblem(
  value: string,
  names: readonly string[],
  groups: readonly AdminGroup[],
  groupId: string | null,
  t: TFunction<'admin'>
): string | null {
  if (value.length > MAX_PROVIDER_NAME_LENGTH) return t('groupDialog.providerNameTooLong')
  if (names.includes(value)) return t('groupDialog.providerNameDuplicate')
  const owner = groups.find((g) => g.managed && g.id !== groupId && g.providerNames.includes(value))
  if (owner) return t('groupDialog.providerNameTaken', { group: owner.name || owner.id })
  if (names.length >= MAX_PROVIDER_NAMES_PER_GROUP) {
    return t('groupDialog.providerNamesMax', { max: MAX_PROVIDER_NAMES_PER_GROUP })
  }
  return null
}

/**
 * The provider names of a group in the group editor: chips with a remove button, and a
 * field to add one (Enter or Add). Names are checked as the server does (length, count,
 * not used by another group).
 */
export function ProviderNamesField({
  names,
  onChange,
  groups,
  groupId
}: {
  names: string[]
  onChange: (names: string[]) => void
  groups: readonly AdminGroup[]
  /** The edited group (its own names are not "taken"); null for a new group. */
  groupId: string | null
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)

  const add = (): void => {
    const value = draft.trim()
    if (!value) return
    const problem = providerNameProblem(value, names, groups, groupId, t)
    if (problem) {
      setError(problem)
      return
    }
    onChange([...names, value])
    setDraft('')
    setError(null)
  }

  return (
    <Field
      label={t('groupDialog.providerNames')}
      hint={t('groupDialog.providerNamesHint')}
      error={error ?? undefined}
    >
      {(ids) => (
        <div className="flex flex-col gap-2">
          {names.length > 0 && (
            <ul className="flex flex-wrap gap-1" aria-label={t('groupDialog.providerNames')}>
              {names.map((name) => (
                <li key={name} className="max-w-full min-w-0">
                  <ValueChip
                    action={
                      <IconButton
                        size="xs"
                        label={t('groupDialog.providerNameRemove', { name })}
                        onClick={() => onChange(names.filter((n) => n !== name))}
                      >
                        <CloseIcon />
                      </IconButton>
                    }
                  >
                    {name}
                  </ValueChip>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <Input
              id={ids.id}
              aria-describedby={ids.describedBy}
              invalid={error !== null}
              value={draft}
              maxLength={MAX_PROVIDER_NAME_LENGTH + 1}
              placeholder={t('groupDialog.providerNamePlaceholder')}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              className="min-w-0 flex-1"
              mono={draft !== ''}
              onChange={(event) => {
                setDraft(event.target.value)
                setError(null)
              }}
              onKeyDown={(event) => {
                // Enter adds the name instead of submitting the dialog.
                if (event.key === 'Enter') {
                  event.preventDefault()
                  add()
                }
              }}
            />
            <Button onClick={add} disabled={draft.trim() === ''}>
              {t('groupDialog.providerNameAdd')}
            </Button>
          </div>
        </div>
      )}
    </Field>
  )
}
