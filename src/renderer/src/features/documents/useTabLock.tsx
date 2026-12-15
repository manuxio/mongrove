import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedConnection } from '@shared/types/connection'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { useAccessContext } from '../access/hooks'
import { canWrite } from '../access/permissions'
import { useTabsStore } from '../tabs/store'
import type { Tab } from '../tabs/types'
import { confirmPendingChanges } from './guard'

export interface TabLock {
  /** The tab is locked (by its own lock or by read-only access). */
  readOnly: boolean
  /** The user may write to the connection (false: the lock cannot be lifted). */
  writable: boolean
  /** Locks, or unlocks (asking first on production connections). */
  toggle: () => void
  /** The production confirmation; render it next to the button. */
  dialog: React.JSX.Element
}

/**
 * Lock / unlock of a tab, shared by the warning bar and the Result toolbar: unlocking a
 * production connection asks for confirmation, read-only access cannot unlock, locking
 * with pending inline changes asks to commit or discard them first.
 */
export function useTabLock(tab: Tab, connection: SavedConnection | undefined): TabLock {
  const { t } = useTranslation('environment')
  const access = useAccessContext()
  const setReadOnly = useTabsStore((s) => s.setReadOnly)
  const [confirming, setConfirming] = useState(false)
  const writable = canWrite(access, connection)
  const readOnly = tab.readOnly || !writable

  const toggle = (): void => {
    if (!writable) return
    if (!tab.readOnly) {
      void confirmPendingChanges(tab.id, 'lock').then((proceed) => {
        if (proceed) setReadOnly(tab.id, true)
      })
    } else if (connection?.config.appearance.environment === 'production') setConfirming(true)
    else setReadOnly(tab.id, false)
  }

  const dialog = (
    <ConfirmDialog
      open={confirming}
      onOpenChange={setConfirming}
      title={t('confirmUnlock.title')}
      message={t('confirmUnlock.message', { connection: connection?.config.name ?? '' })}
      confirmLabel={t('confirmUnlock.confirm')}
      danger
      onConfirm={() => setReadOnly(tab.id, false)}
    />
  )

  return { readOnly, writable, toggle, dialog }
}
