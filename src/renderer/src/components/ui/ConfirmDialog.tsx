import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { isIpcError } from '@shared/types/ipc'
import { Button } from './Button'
import { Dialog, DialogBody, DialogFooter, DialogForm } from './Dialog'
import { InlineStatus } from './InlineStatus'
import { TextField } from './TextField'

export interface ConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Already translated. */
  title: string
  message: ReactNode
  /** Already translated label of the confirm button. */
  confirmLabel: string
  danger?: boolean
  /** When set, the user must type exactly this text before confirming. */
  typedConfirmation?: string
  /** May be async: the dialog stays open (busy) until it settles, and shows its error. */
  onConfirm: () => void | Promise<void>
}

/** Asks for confirmation before an action, optionally with a typed confirmation. */
export function ConfirmDialog(props: ConfirmDialogProps): React.JSX.Element {
  // Remount the body on every opening so the typed text and errors start empty.
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={props.title}
      size="sm"
      layout="custom"
    >
      {props.open && <ConfirmBody {...props} />}
    </Dialog>
  )
}

function ConfirmBody({
  onOpenChange,
  message,
  confirmLabel,
  danger = false,
  typedConfirmation,
  onConfirm
}: ConfirmDialogProps): React.JSX.Element {
  const { t, i18n } = useTranslation('ui')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canConfirm = !busy && (typedConfirmation === undefined || typed === typedConfirmation)

  const confirm = async (): Promise<void> => {
    if (!canConfirm) return
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      onOpenChange(false)
    } catch (err) {
      if (isIpcError(err) && i18n.exists(err.code)) setError(i18n.t(err.code))
      else setError(t('confirm.failed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogForm onSubmit={() => void confirm()}>
      <DialogBody>
        <div className="flex flex-col gap-4">
          <div className="break-words text-fg">{message}</div>
          {typedConfirmation !== undefined && (
            <TextField
              label={t('confirm.typeToConfirm', { text: typedConfirmation })}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              mono
            />
          )}
          {error && (
            <InlineStatus tone="danger" role="alert">
              {error}
            </InlineStatus>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="subtle" onClick={() => onOpenChange(false)} disabled={busy}>
          {t('confirm.cancel')}
        </Button>
        <Button type="submit" variant={danger ? 'danger' : 'primary'} disabled={!canConfirm}>
          {confirmLabel}
        </Button>
      </DialogFooter>
    </DialogForm>
  )
}
