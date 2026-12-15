import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/Button'
import { IconButton } from '@renderer/components/ui/IconButton'
import { CloseIcon, LockIcon } from '@renderer/components/ui/icons'
import type { TabLock } from './useTabLock'

/** How long the hint stays when nobody acts on it. */
const HINT_MS = 8000

/**
 * Shown when Delete is pressed in a locked tab (features/document-editing.md, *Delete*):
 * says the tab is read-only and offers *Unlock* (same as the lock toggle); with read-only
 * access it only says why. Disappears by itself after a few seconds.
 */
export function LockedHint({
  lock,
  onDismiss
}: {
  lock: TabLock
  onDismiss: () => void
}): React.JSX.Element {
  const { t } = useTranslation('documents')
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, HINT_MS)
    return () => window.clearTimeout(timer)
  }, [onDismiss])
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-border bg-surface-muted px-3 py-1.5"
    >
      <LockIcon className="size-3.5 shrink-0 text-fg-muted" />
      <span className="text-fg">
        {lock.writable ? t('lockedHint.message') : t('lockedHint.readOnlyAccess')}
      </span>
      {lock.writable && (
        <Button
          variant="link"
          size="sm"
          onClick={() => {
            onDismiss()
            lock.toggle()
          }}
        >
          {t('lockedHint.unlock')}
        </Button>
      )}
      <IconButton size="xs" label={t('lockedHint.dismiss')} onClick={onDismiss} className="ml-auto">
        <CloseIcon />
      </IconButton>
    </div>
  )
}
