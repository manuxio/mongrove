import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isLocalUsername } from '@shared/types/auth'
import { Button } from '@renderer/components/ui/Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from '@renderer/components/ui/Dialog'
import { InlineStatus } from '@renderer/components/ui/InlineStatus'
import { TextField } from '@renderer/components/ui/TextField'
import { useIsLocalAuth } from '@renderer/platform/mode'
import { useErrorText } from '../connections/error-text'
import { useAdminStore } from './store'
import { TemporaryPasswordDialog } from './TemporaryPasswordDialog'

/**
 * Adds a user by `sub` before their first sign-in, so access can be granted in advance. With
 * local accounts (features/local-auth.md) it creates the account instead, and shows its
 * temporary password once.
 */
export function AddUserDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation('admin')
  const local = useIsLocalAuth()
  const [created, setCreated] = useState<{ name: string; password: string } | null>(null)
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={t('addUser.title')}
        size="sm"
        layout="custom"
      >
        {open && (
          <AddUserForm
            local={local}
            onDone={() => onOpenChange(false)}
            onCreated={(shown) => {
              onOpenChange(false)
              setCreated(shown)
            }}
          />
        )}
      </Dialog>
      <TemporaryPasswordDialog shown={created} onClose={() => setCreated(null)} />
    </>
  )
}

function AddUserForm({
  local,
  onDone,
  onCreated
}: {
  local: boolean
  onDone: () => void
  onCreated: (shown: { name: string; password: string }) => void
}): React.JSX.Element {
  const { t } = useTranslation(['admin', 'common'])
  const errorText = useErrorText()
  const addUser = useAdminStore((state) => state.addUser)
  const putUser = useAdminStore((state) => state.putUser)
  const users = useAdminStore((state) => state.users)
  const [sub, setSub] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Local usernames are lowercase (sign-in is case-insensitive).
  const trimmedSub = local ? sub.trim().toLowerCase() : sub.trim()
  const subError = !trimmedSub
    ? t(local ? 'addLocalUser.subRequired' : 'addUser.subRequired')
    : local && !isLocalUsername(trimmedSub)
      ? t('addLocalUser.subInvalid')
      : users.some((u) => u.sub === trimmedSub && (!local || u.local !== undefined))
        ? t('addUser.subExists')
        : undefined

  const submit = async (): Promise<void> => {
    setTouched(true)
    if (subError) return
    setBusy(true)
    setError(null)
    const request = {
      sub: trimmedSub,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(email.trim() ? { email: email.trim() } : {})
    }
    try {
      if (local) {
        const result = await window.api.admin.createLocalUser(request)
        putUser(result.user)
        onCreated({ name: result.user.name || result.user.sub, password: result.temporaryPassword })
        return
      }
      await addUser(request)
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
          <p className="text-fg-muted">{t(local ? 'addLocalUser.message' : 'addUser.message')}</p>
          <TextField
            label={t(local ? 'addLocalUser.sub' : 'addUser.sub')}
            hint={t(local ? 'addLocalUser.subHint' : 'addUser.subHint')}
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
          {t(local ? 'addLocalUser.confirm' : 'addUser.confirm')}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
