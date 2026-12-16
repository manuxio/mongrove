import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RoleRef, RoleSummary } from '@shared/types/users'
import { builtinRolesOf } from '@shared/users/catalog'
import { Button } from '@renderer/components/ui/Button'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'

/**
 * Role + database + *Grant* (mockup 05). The role field suggests the built-in roles of the
 * chosen database and the custom roles known there; any name can be typed (the server
 * checks it).
 */
export function RolePicker({
  databases,
  customRoles,
  defaultDatabase,
  actionLabel,
  disabled = false,
  onAdd
}: {
  databases: readonly string[]
  /** Custom roles of every database (may be empty when they cannot be listed). */
  customRoles: readonly RoleSummary[]
  defaultDatabase: string
  /** Already translated: *Grant*, *Add*. */
  actionLabel: string
  disabled?: boolean
  onAdd: (role: RoleRef) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const listId = useId()
  const [role, setRole] = useState('')
  const [db, setDb] = useState(defaultDatabase)
  const names = useMemo(() => {
    const all = new Set([...databases, 'admin', db])
    return [...all].filter((name) => name !== '').sort((a, b) => a.localeCompare(b))
  }, [databases, db])
  const suggestions = useMemo(
    () => [
      ...builtinRolesOf(db),
      ...customRoles.filter((r) => r.db === db && !r.isBuiltin).map((r) => r.role)
    ],
    [customRoles, db]
  )
  const canAdd = !disabled && role.trim() !== '' && db !== ''

  const add = (): void => {
    if (!canAdd) return
    onAdd({ role: role.trim(), db })
    setRole('')
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        list={listId}
        aria-label={t('picker.role')}
        placeholder={t('picker.rolePlaceholder')}
        value={role}
        onChange={(event) => setRole(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            add()
          }
        }}
        disabled={disabled}
        spellCheck={false}
        autoComplete="off"
        className="min-w-36 flex-1"
      />
      <datalist id={listId}>
        {suggestions.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <NativeSelect<string>
        value={db}
        onChange={setDb}
        ariaLabel={t('picker.database')}
        disabled={disabled}
        className="min-w-32 flex-1"
        options={names.map((name) => ({ value: name, label: name }))}
      />
      <Button onClick={add} disabled={!canAdd}>
        {actionLabel}
      </Button>
    </div>
  )
}
