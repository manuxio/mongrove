import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CLUSTER_ACTIONS, DATABASE_ACTIONS, PRIVILEGE_ACTIONS } from '@shared/users/catalog'
import { Badge } from '@renderer/components/ui/Badge'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon } from '@renderer/components/ui/icons'
import { Input } from '@renderer/components/ui/Input'
import { NativeSelect } from '@renderer/components/ui/Select'
import { randomId } from '@renderer/lib/random-id'
import type { PrivilegeDraft, ResourceKind } from './users-model'

const KINDS: readonly ResourceKind[] = ['database', 'cluster', 'anyResource']

/** Suggested actions for a resource kind (any name can still be typed). */
function actionsFor(kind: ResourceKind): readonly string[] {
  if (kind === 'cluster') return CLUSTER_ACTIONS
  if (kind === 'database') return DATABASE_ACTIONS
  return PRIVILEGE_ACTIONS
}

export function newPrivilegeDraft(db: string): PrivilegeDraft {
  return { id: randomId(), kind: 'database', db, collection: '', actions: [] }
}

/**
 * Privileges of a custom role: one row per resource (database / collection, cluster or any
 * resource) with its actions, picked from the MongoDB action list or typed.
 */
export function PrivilegesEditor({
  value,
  onChange,
  defaultDatabase,
  invalidIndex
}: {
  value: readonly PrivilegeDraft[]
  onChange: (value: PrivilegeDraft[]) => void
  defaultDatabase: string
  /** Row to mark (no actions), if any. */
  invalidIndex?: number
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const update = (id: string, patch: Partial<PrivilegeDraft>): void =>
    onChange(value.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  return (
    <div className="flex flex-col gap-2">
      {value.length === 0 && <p className="text-ui-sm text-fg-muted">{t('privileges.none')}</p>}
      {value.map((privilege, index) => (
        <PrivilegeRow
          key={privilege.id}
          privilege={privilege}
          index={index}
          invalid={invalidIndex === index}
          onChange={(patch) => update(privilege.id, patch)}
          onRemove={() => onChange(value.filter((p) => p.id !== privilege.id))}
        />
      ))}
      <div>
        <Button onClick={() => onChange([...value, newPrivilegeDraft(defaultDatabase)])}>
          {t('privileges.add')}
        </Button>
      </div>
    </div>
  )
}

function PrivilegeRow({
  privilege,
  index,
  invalid,
  onChange,
  onRemove
}: {
  privilege: PrivilegeDraft
  index: number
  invalid: boolean
  onChange: (patch: Partial<PrivilegeDraft>) => void
  onRemove: () => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const listId = useId()
  const [action, setAction] = useState('')
  const number = index + 1

  const addAction = (): void => {
    const name = action.trim()
    if (name === '') return
    if (!privilege.actions.includes(name)) onChange({ actions: [...privilege.actions, name] })
    setAction('')
  }

  return (
    <fieldset
      className={`flex flex-col gap-2 rounded-panel border p-3 ${invalid ? 'border-danger' : 'border-border'}`}
    >
      <legend className="sr-only">{t('privileges.rowLabel', { number })}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect<ResourceKind>
          value={privilege.kind}
          onChange={(kind) => onChange({ kind })}
          ariaLabel={t('privileges.resource', { number })}
          className="w-52"
          options={KINDS.map((kind) => ({ value: kind, label: t(`privileges.kind.${kind}`) }))}
        />
        {privilege.kind === 'database' && (
          <>
            <Input
              aria-label={t('privileges.database', { number })}
              placeholder={t('privileges.anyDatabase')}
              value={privilege.db}
              onChange={(event) => onChange({ db: event.target.value })}
              spellCheck={false}
              mono
              className="min-w-28 flex-1"
            />
            <Input
              aria-label={t('privileges.collection', { number })}
              placeholder={t('privileges.anyCollection')}
              value={privilege.collection}
              onChange={(event) => onChange({ collection: event.target.value })}
              spellCheck={false}
              mono
              className="min-w-28 flex-1"
            />
          </>
        )}
        <span className="flex-1" />
        <IconButton size="sm" label={t('privileges.remove', { number })} onClick={onRemove}>
          <CloseIcon />
        </IconButton>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {privilege.actions.map((name) => (
          <span key={name} className="inline-flex items-center gap-0.5">
            <Badge>{name}</Badge>
            <IconButton
              size="xs"
              label={t('privileges.removeAction', { action: name })}
              onClick={() => onChange({ actions: privilege.actions.filter((a) => a !== name) })}
            >
              <CloseIcon />
            </IconButton>
          </span>
        ))}
        {privilege.actions.length === 0 && (
          <span className={`text-ui-sm ${invalid ? 'text-danger' : 'text-fg-muted'}`}>
            {t('privileges.noActions')}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Input
          list={listId}
          aria-label={t('privileges.action', { number })}
          placeholder={t('privileges.actionPlaceholder')}
          value={action}
          onChange={(event) => setAction(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addAction()
            }
          }}
          spellCheck={false}
          autoComplete="off"
          mono
          className="min-w-40 flex-1"
        />
        <datalist id={listId}>
          {actionsFor(privilege.kind)
            .filter((name) => !privilege.actions.includes(name))
            .map((name) => (
              <option key={name} value={name} />
            ))}
        </datalist>
        <Button onClick={addAction} disabled={action.trim() === ''}>
          {t('privileges.addAction')}
        </Button>
      </div>
    </fieldset>
  )
}
