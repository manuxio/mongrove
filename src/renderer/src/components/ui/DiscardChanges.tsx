/**
 * "Discard changes?" before closing an editor dialog with typed input (Escape, the close
 * button, a click outside, Cancel), as the document editor does; a dialog with nothing
 * typed closes at once.
 */
import { useCallback, useEffect, useRef, useState, type RefObject, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from './ConfirmDialog'

/** Asks to discard; returns true when it took over the closing (something would be lost). */
export type CloseGuard = () => boolean

export interface DiscardChangesOptions {
  /** Closing now would lose what the user typed. */
  dirty: boolean
  /** Closes the dialog for real. */
  close: () => void
  /** Already translated; default: the generic texts of `ui:discard`. */
  title?: string
  message?: string
  confirmLabel?: string
}

export interface DiscardChanges {
  /** Asks when dirty (true), otherwise does nothing (false). */
  guard: CloseGuard
  /** Asks when dirty, otherwise closes: for Cancel and the dialog's `onOpenChange`. */
  requestClose: () => void
  /** The question; render it once inside the dialog's body. */
  confirmDialog: ReactNode
}

export function useDiscardChanges({
  dirty,
  close,
  title,
  message,
  confirmLabel
}: DiscardChangesOptions): DiscardChanges {
  const { t } = useTranslation('ui')
  const [asking, setAsking] = useState(false)
  const guard = useCallback((): boolean => {
    if (!dirty) return false
    setAsking(true)
    return true
  }, [dirty])
  const requestClose = useCallback(() => {
    if (!guard()) close()
  }, [guard, close])
  const confirmDialog = (
    <ConfirmDialog
      open={asking}
      onOpenChange={setAsking}
      title={title ?? t('discard.title')}
      message={message ?? t('discard.message')}
      confirmLabel={confirmLabel ?? t('discard.confirm')}
      danger
      onConfirm={close}
    />
  )
  return { guard, requestClose, confirmDialog }
}

/**
 * For dialogs whose body (with the typed state) is a child of the `Dialog`: the dialog
 * passes `onOpenChange` through this, and the body registers its guard with
 * `useRegisterCloseGuard`.
 */
export function useCloseGuard(onOpenChange: (open: boolean) => void): {
  guardRef: RefObject<CloseGuard | null>
  onOpenChange: (open: boolean) => void
} {
  const guardRef = useRef<CloseGuard | null>(null)
  const guarded = useCallback(
    (open: boolean) => {
      if (!open && guardRef.current?.()) return
      onOpenChange(open)
    },
    [onOpenChange]
  )
  return { guardRef, onOpenChange: guarded }
}

/** Registers the body's guard with the dialog (see `useCloseGuard`). */
export function useRegisterCloseGuard(
  guardRef: RefObject<CloseGuard | null>,
  guard: CloseGuard
): void {
  useEffect(() => {
    guardRef.current = guard
    return () => {
      guardRef.current = null
    }
  }, [guardRef, guard])
}
