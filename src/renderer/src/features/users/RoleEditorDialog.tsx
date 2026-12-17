import { useCallback, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { RoleDetails, RoleRef } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import {
  useCloseGuard,
  useDiscardChanges,
  useRegisterCloseGuard,
  type CloseGuard
} from '@renderer/components/ui/DiscardChanges'
import { Field } from '@renderer/components/ui/Field'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { NativeSelect } from '@renderer/components/ui/Select'
import { TextField } from '@renderer/components/ui/TextField'
import { randomId } from '@renderer/lib/random-id'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { ALL_DATABASES } from '../tabs/types'
import { PrivilegesEditor } from './PrivilegesEditor'
import { RoleList } from './RoleList'
import { RolePicker } from './RolePicker'
import type { RoleKey } from './RolesSection'
import type { UsersTabContext } from './UsersTabView'
import { UsersError } from './UsersError'
import {
  addRole,
  fromPrivilegeDraft,
  removeRole,
  toPrivilegeDraft,
  validateRoleForm,
  type PrivilegeDraft
} from './users-model'

export type RoleEditorTarget = { mode: 'create' } | { mode: 'edit'; details: RoleDetails }

/**
 * Create or edit a custom role: name and database (create only), privileges and inherited
 * roles (`createRole` / `updateRole`, which replaces both lists).
 */
export function RoleEditorDialog({
  target,
  onClose,
  context,
  onSaved
}: {
  target: RoleEditorTarget | null
  onClose: () => void
  context: UsersTabContext
  onSaved: (key: RoleKey) => void
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const title =
    target?.mode === 'edit'
      ? t('roleForm.editTitle', { role: target.details.role })
      : t('roleForm.createTitle')
  // Closing with changes asks first.
  const { guardRef, onOpenChange } = useCloseGuard(
    useCallback(
      (open: boolean) => {
        if (!open) onClose()
      },
      [onClose]
    )
  )
  return (
    <Dialog
      open={target !== null}
      onOpenChange={onOpenChange}
      title={title}
      size="lg"
      layout="custom"
    >
      {target && (
        <RoleForm
          target={target}
          onClose={onClose}
          context={context}
          onSaved={onSaved}
          closeGuardRef={guardRef}
        />
      )}
    </Dialog>
  )
}

/** What the role form describes, to tell whether closing would lose changes. */
function formContent(
  name: string,
  database: string,
  privileges: readonly PrivilegeDraft[],
  roles: readonly RoleRef[]
): string {
  return JSON.stringify({
    name,
    database,
    privileges: privileges.map(({ id: _id, ...privilege }) => privilege),
    roles
  })
}

function RoleForm({
  target,
  onClose,
  context,
  onSaved,
  closeGuardRef
}: {
  target: RoleEditorTarget
  onClose: () => void
  context: UsersTabContext
  onSaved: (key: RoleKey) => void
  closeGuardRef: RefObject<CloseGuard | null>
}): React.JSX.Element {
  const { t } = useTranslation('users')
  const { tab, databases, customRoles } = context
  const editing = target.mode === 'edit' ? target.details : null
  const initialDb = editing?.db ?? (tab.database === ALL_DATABASES ? 'admin' : tab.database)
  const [name, setName] = useState(editing?.role ?? '')
  const [database, setDatabase] = useState(initialDb)
  const [privileges, setPrivileges] = useState<PrivilegeDraft[]>(
    () => editing?.privileges.map((p) => toPrivilegeDraft(p, randomId())) ?? []
  )
  const [roles, setRoles] = useState<RoleRef[]>(editing?.roles ?? [])
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)
  // What the form started from (privilege ids are drawn here: compared without them).
  const [initial] = useState(() => formContent(name, database, privileges, roles))
  const discard = useDiscardChanges({
    dirty: !busy && formContent(name, database, privileges, roles) !== initial,
    close: onClose
  })
  useRegisterCloseGuard(closeGuardRef, discard.guard)

  const names = useMemo(
    () => [...new Set([...databases, 'admin', initialDb])].sort((a, b) => a.localeCompare(b)),
    [databases, initialDb]
  )
  const errors = validateRoleForm(name, privileges)
  const valid = errors.name === undefined && errors.privilegeWithoutActions === undefined

  const submit = async (): Promise<void> => {
    setSubmitted(true)
    if (!valid || busy) return
    setBusy(true)
    setError(null)
    const request = {
      connectionId: tab.connectionId,
      database,
      role: name.trim(),
      privileges: privileges.map(fromPrivilegeDraft),
      roles
    }
    try {
      if (editing) await window.api.users.updateRole(request)
      else await window.api.users.createRole(request)
      onSaved({ role: request.role, db: database })
      onClose()
    } catch (err) {
      setError(toErrorInfo(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label={t('roleForm.name')}
              value={name}
              onChange={(event) => setName(event.target.value)}
              error={submitted && errors.name ? t(errors.name) : undefined}
              disabled={editing !== null}
              autoComplete="off"
              spellCheck={false}
              autoFocus={editing === null}
              mono
            />
            <Field label={t('roleForm.database')} hint={t('roleForm.databaseHint')}>
              {(ids) => (
                <NativeSelect<string>
                  id={ids.id}
                  ariaDescribedBy={ids.describedBy}
                  value={database}
                  onChange={setDatabase}
                  disabled={editing !== null}
                  options={names.map((db) => ({ value: db, label: db }))}
                />
              )}
            </Field>
          </div>
          <section className="flex flex-col gap-2">
            <h3 className="text-fg-muted">{t('roleForm.privileges')}</h3>
            <PrivilegesEditor
              value={privileges}
              onChange={setPrivileges}
              defaultDatabase={database}
              invalidIndex={submitted ? errors.privilegeWithoutActions : undefined}
            />
            {submitted && errors.privilegeWithoutActions !== undefined && (
              <p role="alert" className="text-ui-sm text-danger">
                {t('roleForm.actionsRequired', { number: errors.privilegeWithoutActions + 1 })}
              </p>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-fg-muted">{t('roleForm.inheritedRoles')}</h3>
            <RoleList roles={roles} onRemove={(role) => setRoles((r) => removeRole(r, role))} />
            <RolePicker
              databases={databases}
              customRoles={customRoles}
              defaultDatabase={database}
              actionLabel={t('picker.add')}
              onAdd={(role) => setRoles((r) => addRole(r, role))}
            />
          </section>
          {error && <UsersError error={error} />}
        </div>
      </DialogBody>
      <DialogFooter
        start={busy ? <InlineStatus tone="busy">{t('roleForm.saving')}</InlineStatus> : undefined}
      >
        <Button variant="subtle" onClick={discard.requestClose} disabled={busy}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || (submitted && !valid)}>
          {editing ? t('roleForm.save') : t('roleForm.create')}
        </Button>
      </DialogFooter>
      {discard.confirmDialog}
    </DialogForm>
  )
}
