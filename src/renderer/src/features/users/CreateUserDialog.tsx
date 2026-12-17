import { useCallback, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { USER_MECHANISMS, type RoleRef, type UserMechanism } from '@shared/types/users'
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
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { ALL_DATABASES } from '../tabs/types'
import { CustomDataField, useCustomDataError } from './CustomDataField'
import { MechanismsField } from './MechanismsField'
import { PasswordInput } from './PasswordInput'
import { RoleList } from './RoleList'
import { RolePicker } from './RolePicker'
import type { UserKey } from './UsersSection'
import type { UsersTabContext } from './UsersTabView'
import { UsersError } from './UsersError'
import { addRole, parseCustomData, removeRole } from './users-model'

interface CreateUserDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  context: UsersTabContext
  onCreated: (key: UserKey) => void
}

/**
 * *Add user*: name, authentication database, password (with generator and strength hint),
 * roles, mechanisms and custom data. The form, password included, is dropped when the dialog
 * closes (the body is remounted on every opening).
 */
export function CreateUserDialog(props: CreateUserDialogProps): React.JSX.Element {
  const { t } = useTranslation('users')
  // Closing with something typed asks first.
  const { guardRef, onOpenChange } = useCloseGuard(props.onOpenChange)
  return (
    <Dialog
      open={props.open}
      onOpenChange={onOpenChange}
      title={t('create.title')}
      size="lg"
      layout="custom"
    >
      {props.open && <CreateUserForm {...props} closeGuardRef={guardRef} />}
    </Dialog>
  )
}

function CreateUserForm({
  onOpenChange,
  context,
  onCreated,
  closeGuardRef
}: CreateUserDialogProps & { closeGuardRef: RefObject<CloseGuard | null> }): React.JSX.Element {
  const { t } = useTranslation('users')
  const customDataError = useCustomDataError()
  const { tab, databases, customRoles } = context
  const initialDb = tab.database === ALL_DATABASES ? 'admin' : tab.database
  const [name, setName] = useState('')
  const [database, setDatabase] = useState(initialDb)
  const [password, setPassword] = useState('')
  const [roles, setRoles] = useState<RoleRef[]>([])
  const [mechanisms, setMechanisms] = useState<UserMechanism[]>([...USER_MECHANISMS])
  const [customData, setCustomData] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)
  const close = useCallback(() => onOpenChange(false), [onOpenChange])
  const discard = useDiscardChanges({
    dirty:
      !busy &&
      (name !== '' ||
        database !== initialDb ||
        password !== '' ||
        roles.length > 0 ||
        mechanisms.length !== USER_MECHANISMS.length ||
        customData !== ''),
    close
  })
  useRegisterCloseGuard(closeGuardRef, discard.guard)

  const parsed = useMemo(() => parseCustomData(customData), [customData])
  const names = useMemo(
    () => [...new Set([...databases, 'admin', initialDb])].sort((a, b) => a.localeCompare(b)),
    [databases, initialDb]
  )
  const nameError = submitted && name.trim() === '' ? t('create.nameRequired') : undefined
  const passwordError = submitted && password === '' ? t('create.passwordRequired') : undefined
  const valid = name.trim() !== '' && password !== '' && parsed.ok

  const submit = async (): Promise<void> => {
    setSubmitted(true)
    if (!valid || busy || !parsed.ok) return
    setBusy(true)
    setError(null)
    try {
      await window.api.users.create({
        connectionId: tab.connectionId,
        database,
        user: name.trim(),
        password,
        roles,
        mechanisms,
        ...(parsed.value === undefined ? {} : { customData: parsed.value })
      })
      onCreated({ user: name.trim(), db: database })
      onOpenChange(false)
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
              label={t('create.name')}
              value={name}
              onChange={(event) => setName(event.target.value)}
              error={nameError}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              mono
            />
            <Field label={t('create.authDatabase')} hint={t('create.authDatabaseHint')}>
              {(ids) => (
                <NativeSelect<string>
                  id={ids.id}
                  ariaDescribedBy={ids.describedBy}
                  value={database}
                  onChange={setDatabase}
                  options={names.map((db) => ({ value: db, label: db }))}
                />
              )}
            </Field>
          </div>
          <PasswordInput
            label={t('create.password')}
            value={password}
            onChange={setPassword}
            error={passwordError}
          />
          <Field label={t('create.roles')} hint={t('create.rolesHint')}>
            {() => (
              <div className="flex flex-col gap-2">
                <RoleList roles={roles} onRemove={(role) => setRoles((r) => removeRole(r, role))} />
                <RolePicker
                  databases={databases}
                  customRoles={customRoles}
                  defaultDatabase={database}
                  actionLabel={t('picker.add')}
                  onAdd={(role) => setRoles((r) => addRole(r, role))}
                />
              </div>
            )}
          </Field>
          <MechanismsField value={mechanisms} onChange={setMechanisms} />
          <CustomDataField
            value={customData}
            onChange={setCustomData}
            error={customDataError(parsed)}
          />
          {error && <UsersError error={error} />}
        </div>
      </DialogBody>
      <DialogFooter
        start={busy ? <InlineStatus tone="busy">{t('create.creating')}</InlineStatus> : undefined}
      >
        <Button variant="subtle" onClick={discard.requestClose} disabled={busy}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || (submitted && !valid)}>
          {t('create.confirm')}
        </Button>
      </DialogFooter>
      {discard.confirmDialog}
    </DialogForm>
  )
}
