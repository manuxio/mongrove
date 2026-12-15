import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { TextField } from '@renderer/components/ui/TextField'
import { useErrorText } from '../connections/error-text'
import { useAdminStore } from './store'

/** Adds a user by `sub` before their first sign-in, so access can be granted in advance. */
export function AddUserDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('addUser.title')}
      size="sm"
      layout="custom"
    >
      {open && <AddUserForm onDone={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function AddUserForm({ onDone }: { onDone: () => void }): React.JSX.Element {
  const { t } = useTranslation(['admin', 'common'])
  const errorText = useErrorText()
  const addUser = useAdminStore((state) => state.addUser)
  const users = useAdminStore((state) => state.users)
  const [sub, setSub] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmedSub = sub.trim()
  const subError = !trimmedSub
    ? t('addUser.subRequired')
    : users.some((u) => u.sub === trimmedSub)
      ? t('addUser.subExists')
      : undefined

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (subError) return
    setBusy(true)
    setError(null)
    try {
      await addUser({
        sub: trimmedSub,
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(email.trim() ? { email: email.trim() } : {})
      })
      onDone()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void submit()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <p className="text-fg-muted">{t('addUser.message')}</p>
          <TextField
            label={t('addUser.sub')}
            hint={t('addUser.subHint')}
            value={sub}
            onChange={(event) => setSub(event.target.value)}
            error={touched ? subError : undefined}
            mono
            spellCheck={false}
            autoFocus
          />
          <TextField
            label={t('addUser.name')}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <TextField
            label={t('addUser.email')}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            spellCheck={false}
          />
        </div>
      </DialogBody>
      <DialogFooter
        start={
          <div role="status" aria-live="polite" className="min-w-0 flex-1">
            {error && <InlineStatus tone="danger">{error}</InlineStatus>}
          </div>
        }
      >
        <Button variant="subtle" onClick={onDone}>
          {t('common:actions.cancel')}
        </Button>
        <Button variant="primary" type="submit" disabled={busy}>
          {t('addUser.confirm')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
