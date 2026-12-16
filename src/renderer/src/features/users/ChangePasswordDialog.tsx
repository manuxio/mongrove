import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserMechanism, UserRef } from '@shared/types/users'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { toErrorInfo, type ErrorInfo } from '../explorer/errors'
import { PasswordInput } from './PasswordInput'
import { UsersError } from './UsersError'

interface ChangePasswordDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: UserRef
  /** The mechanisms chosen in the editor (a new password can add one). */
  mechanisms: UserMechanism[]
  onChanged: () => void
}

/**
 * *Change password* of a user (`updateUser` with `pwd`). The password exists only while the
 * dialog is open: the form is remounted on every opening and dropped when it closes.
 */
export function ChangePasswordDialog(props: ChangePasswordDialogProps): React.JSX.Element {
  const { t } = useTranslation('users')
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('password.title', { user: props.target.user })}
      size="md"
      layout="custom"
    >
      {props.open && <ChangePasswordForm {...props} />}
    </Dialog>
  )
}

function ChangePasswordForm({
  onOpenChange,
  target,
  mechanisms,
  onChanged
}: ChangePasswordDialogProps): React.JSX.Element {
  const { t } = useTranslation('users')
  const [password, setPassword] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ErrorInfo | null>(null)

  const submit = async (): Promise<void> => {
    setSubmitted(true)
    if (password === '' || busy) return
    setBusy(true)
    setError(null)
    try {
      await window.api.users.update({ ...target, password, mechanisms })
      onOpenChange(false)
      onChanged()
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
          <PasswordInput
            label={t('password.new')}
            value={password}
            onChange={setPassword}
            error={submitted && password === '' ? t('create.passwordRequired') : undefined}
            autoFocus
          />
          <p className="text-ui-sm text-fg-muted">
            {t('password.mechanisms', { mechanisms: mechanisms.join(', ') })}
          </p>
          {error && <UsersError error={error} />}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
          {t('dialog.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {t('password.confirm')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
